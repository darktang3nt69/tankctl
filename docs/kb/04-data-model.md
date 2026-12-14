# 04 — Data Model

## Where the schema really comes from

- **Operational DB (`tankctl`)**: created at startup by `Base.metadata.create_all()` over the SQLAlchemy models in `src/infrastructure/db/models/__init__.py`. **The models are the source of truth.** `create_all` only creates *missing tables*; it never alters existing ones, so adding a column to a model needs a manual `ALTER`.
- **Telemetry DB (`tankctl_telemetry`)**: `migrations/001_create_telemetry_table.sql` is executed at startup by `Database._init_timescale_schema`.
- **`migrations/*.sql`** in git: `001, 010, 012, 013, 014` only. Others (002–009, 011) referenced by docs/CLAUDE.md are **not in the repo** (deleted in the fail-safe housekeeping pass). `010` and `012` are documentation-grade (and `010`'s FK `devices(id)` is wrong — column is `device_id`). `013`/`014` are real manual `ALTER`s for DBs created before the models gained those columns. There is no migration tracker.

## Operational tables (Postgres)

### `devices` (`DeviceModel`)
`device_id` PK varchar(50) · `device_secret` · `status` (`online|offline|time_unknown`) · `firmware_version` · `created_at` · `last_seen` · `uptime_ms` · `rssi` · `wifi_status` · `temp_threshold_low/high` · `device_name` · `location` · `icon_type` (default `fish_bowl`) · `description`.
`mqtt_password` exists only on the domain object at registration time — never persisted.

### `device_shadows`
`device_id` PK · `desired` text(JSON) · `reported` text(JSON) · `version` int · `created_at/updated_at`.
`version` increments on every `update_desired` (not on reported).

### `commands`
`id` PK · `device_id` · `command` varchar(100) · `value` varchar(250) · `version` int (per-device, monotonic by construction: latest+1) · `status` (`pending|sent|executed|failed|timeout`; `timeout` is defined but nothing sets it) · `created_at/sent_at/executed_at`.
Command `metadata` (firmware update `{url, version, checksum}`) lives only on the in-memory object and in the MQTT payload — **not stored**.

### `events`
`id` · `event` (indexed) · `device_id` (indexed) · `timestamp` float epoch (indexed) · `metadata` JSON text (ORM attr `event_metadata`) · `created_at`. Append-only; also the store for dismissals.

### `light_schedules`
`id` · `device_id` **unique** (one schedule per device) · `enabled` · `on_time` / `off_time` (Time) · timestamps.

### `water_schedules`
`schedule_type` (`weekly|custom|interval`) · `days_of_week` ("1,3,5" csv) · `schedule_date` (YYYY-MM-DD, custom) · `interval_days` · `schedule_time` · `notes` · `completed` · `enabled` · water-test readings `ph, ammonia, nitrite, nitrate, tds` · `last_reminder_sent_at` · prefs `notify_24h, notify_1h, notify_on_time` · timestamps.

### `warning_acknowledgements`
`device_id` · `warning_code` · `acknowledged_at`. Used by device warnings (`status` topic) the user has acknowledged.

### `device_push_tokens`
`device_id` · `token` **unique** · `platform` (`android|ios|web`) · `last_seen`. Maps FCM tokens to the tank(s) they want alerts for.

### `device_relay_config`
`device_id` · `relay_name` · `gpio_pin` (0–39) · `active_level` (`LOW|HIGH`) · `default_state` (`on|off`) · **`fail_safe_default`** (`on|off`, NOT NULL, no default) · **`cutoff_ceiling_seconds`** (nullable int > 0; NULL = no ceiling) · timestamps.
Constraints: unique `(device_id, relay_name)`, unique `(device_id, gpio_pin)`, CHECKs on enums and ceiling. **No FK to `devices`** in the ORM model (the `012` SQL has one with `ON DELETE CASCADE`; they diverge).

### `firmware_releases` / `firmware_deployments`
`releases`: `version` unique, `filename`, `file_size`, `checksum`, `platform` (default `esp32`), `release_notes`, dates. `deployments`: `release_id` FK, `device_id` FK→`devices.device_id` ON DELETE CASCADE, `status` (`pending|updating|success|failed`), `error_message`, `command_version`, timestamps. **Tables exist; no code reads or writes them.**

## Telemetry (TimescaleDB DB)

```sql
telemetry(
  time TIMESTAMPTZ NOT NULL,
  device_id TEXT NOT NULL,
  temperature DOUBLE PRECISION,
  tds DOUBLE PRECISION,        -- replaced the old "humidity" column (migration 014)
  pressure DOUBLE PRECISION,
  metadata JSONB)
INDEX (device_id, time DESC); partial indexes on temperature, tds
```

Wide table (one row per sample, one column per metric) — **not** the `metric_name/metric_value` shape shown in `README.md`/`agents.md`. Migration `001` as committed has **no `create_hypertable` call and no retention policy**; it is a plain Postgres table with indexes unless someone applies hypertable setup separately. The code tolerates those statements failing, which suggests earlier versions had them.

Writes ignore `temperature == 0.0` (treated as sensor-disconnected). Reads: raw window, per-metric, and hourly summary (`/telemetry/hourly/summary`, computed by `TelemetryRepository`, not a continuous aggregate — startup explicitly skips any `telemetry_hourly`/`continuous_aggregate` statements).

Grafana reads this DB directly (`grafana/provisioning/datasources/timescaledb.yml`).

## Entity relationships (logical)

```
devices 1──1 device_shadows
devices 1──1 light_schedules
devices 1──* device_relay_config   (relay_name ties to shadow keys and command names)
devices 1──* commands, events, water_schedules, device_push_tokens, warning_acknowledgements
devices 1──* telemetry (other DB, no FK)
devices 1──* firmware_deployments *──1 firmware_releases
```

Key coupling: **a shadow key == a relay_name == the `<x>` in command `set_<x>`.** Rename a relay and you break that chain.
