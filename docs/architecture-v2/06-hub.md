# 06 — Hub

The hub is one Python 3.12 process (FastAPI + uvicorn, single worker) in one container. It never sits in the safety path (D3, D21). It owns: registry, intended configuration, history, events/audit, alerts and notifications, water log, fleet OTA, authentication for humans, and the static SPA.

## 1. Process architecture

```
                                   ┌──────────────────────────── hub process ────────────────────────────┐
 Browser ── HTTP/WS ──▶ uvicorn ──▶│ api/  (routers, auth, SSE/WS fan-out)                                │
                                   │   │                                                                  │
                                   │   ▼                                                                  │
                                   │ services/ (config_service, override_service, tank_service,           │
                                   │            water_service, fleet_service, alert_service)             │
                                   │   │                       ▲                                          │
                                   │   ▼                       │ events                                   │
                                   │ devices/  ConnectionManager ── 1 asyncio Task per tank ──▶ ESP32    │
                                   │            (DeviceClient: httpx + websockets, sync, backfill)        │
                                   │   │                                                                  │
                                   │   ▼                                                                  │
                                   │ store/  SQLite (WAL) via a single writer queue + read pool           │
                                   │ jobs/   rollup, retention, backup, water reminders, alert timers,    │
                                   │         rollout runner                                               │
                                   │ notify/ ntfy, webhook   bridges/ prometheus, mqtt-ha (optional)      │
                                   └──────────────────────────────────────────────────────────────────────┘
```

### Module layout

```
hub/
  app/
    main.py                 # create_app(), lifespan (start/stop manager, jobs)
    settings.py             # env-driven (pydantic-settings)
    contract/               # GENERATED pydantic models (do not edit)
    api/                    # routers: auth, tanks, state, config, overrides, history, events,
                            #          alerts, water, notify, firmware, rollouts, templates, settings, ws, health
    devices/
      client.py             # DeviceClient: REST + WS to one tank, retries, auth, timeouts
      manager.py            # ConnectionManager: lifecycle, state machine, reconnect/backoff
      sync.py               # resync algorithm (§3)
      ingest.py             # sample/event/relay ingestion → store + bus
    services/               # business rules (no I/O besides store + devices)
    store/                  # db.py, migrations/, repositories (thin), queries
    alerts/                 # rules.py, engine.py, state.py
    notify/                 # ntfy.py, webhook.py, throttling
    water/                  # schedule expansion, reminders, test bands
    fleet/                  # image store, signing verify, rollouts
    bridges/                # prometheus.py, mqtt_ha.py (optional)
    jobs/                   # APScheduler-free: asyncio periodic tasks with jitter
    bus.py                  # in-process pub/sub for UI fan-out & alerts (tiny)
  migrations/               # numbered SQL (see §5.3)
  tests/
```

Design choices: asyncio throughout; one DB writer coroutine fed by a queue (SQLite single-writer), reads via `aiosqlite` connections; no ORM — SQL in `store/queries/*.sql` loaded at start (keeps schema/migrations explicit). Event bus is an in-process `asyncio` fan-out (≈ 40 lines) used only to feed WebSocket clients and the alert engine.

## 2. Connection manager and per-tank state machine

Each registered tank has a `TankConnection` task:

```
          ┌───────────┐ resolve ok  ┌───────────┐ 200 /info ┌───────────┐ auth ok  ┌──────────┐ done  ┌───────────┐
 start ──▶│ RESOLVING │────────────▶│ CONNECTING│──────────▶│ HANDSHAKE │─────────▶│ SYNCING  │──────▶│ STREAMING │
          └─────▲─────┘             └─────┬─────┘           └─────┬─────┘          └────┬─────┘       └─────┬─────┘
                │ backoff(1s→30s,jitter)   │ fail                  │ 401/identity mismatch│ fail             │ ws closed / ping timeout
                └────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **RESOLVING**: mDNS `tankctl-<id>.local` (via `zeroconf`) with cache; falls back to configured `address`.
- **HANDSHAKE**: `GET /info`; verify `id` matches registry (else `identity_mismatch` + alert; never push config); check `api`/`schema` compat (§8.4); `boot_id` compared with last seen.
- **SYNCING** (see §3). **STREAMING**: WS open, hub sends `auth`, device sends `hello`; pings every 15 s from the device, hub treats 45 s without any frame as dead.
- Tank connectivity status exposed to the UI: `connecting | online | degraded | offline | identity_mismatch | auth_failed`.
  - `online`: STREAMING.
  - `degraded`: STREAMING but device reports `time.trusted=false` or `config.valid=false` or `latched` relay.
  - `offline`: not streaming for ≥ 30 s (before that: `connecting`).
- Concurrency: up to 64 tank tasks; one `httpx.AsyncClient` per tank with 3 s connect / 5 s read timeouts; WS reconnect backoff 1,2,4,8,15,30 s with ±20 % jitter, capped at 30 s forever (no give-up).
- Every outbound mutation (config push, override) is performed by the tank's task via a command channel (`asyncio.Queue`) so mutations are serialised per tank and share the same backoff/health logic; API callers `await` a future with a 5 s timeout.

## 3. Sync algorithm (on every (re)connect)

Idempotent; no memory of what was missed is required.

1. `GET /state` → store `last_state`, update `tanks.last_seen`, `fw_version`, `boot_id`.
2. **Config reconcile** (§8): compare `state.config.{rev,hash}` with `intended`.
3. **History backfill**: `GET /history?since=<last_sample_ts - 2 min>` (bounded to 24 h); upsert samples at 1-min resolution *only for minutes with no existing sample* (live samples win).
4. **Event catch-up**: `GET /events?boot_id=<known>&since_seq=<known>`; if `reset: true` (device rebooted) ingest whole ring de-duplicated by `(boot_id, seq)`; always emit hub event `device_online`.
5. Open WS; process `hello`; start ingest of deltas.
6. Evaluate alert conditions immediately against `last_state` (so a tank that comes back with `time_untrusted` alerts at once).

Duplicate protection: events carry `(boot_id, seq)` unique key in `device_events` table; samples unique on `(tank_id, ts)`.

## 4. Ingest pipeline

```
WS frame / REST result
   └─▶ validate against generated model (extra fields ignored)
        ├─ relay/sample/event/config → update `tank_runtime` (in-memory) + enqueue DB writes
        ├─ bus.publish(tank_id, ui_event)  → browser WS clients
        └─ alert_engine.on_state(tank_id, snapshot)
```

- The live 10 s samples go to browsers as they come; the DB gets one a minute per tank, their mean. Events are written immediately (small).
- `tank_runtime` (dict) holds last state for fast UI reads (`GET /tanks` is served from memory + DB registry).

## 5. Storage

### 5.1 Principles
SQLite file `/data/hub.db`, WAL, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`. Single writer coroutine. Timestamps stored as integer **epoch seconds UTC** (`ts`), except audit/water fields which use ISO strings where human readability matters. IDs: integer PKs; tanks keyed by their string `id` (immutable).

### 5.2 DDL (initial, `001_init.sql`)

```sql
CREATE TABLE tanks (
  id              TEXT PRIMARY KEY CHECK (id GLOB '[a-z0-9]*'),
  name            TEXT NOT NULL,
  location        TEXT,
  icon            TEXT NOT NULL DEFAULT 'fish_bowl',
  description     TEXT,
  address         TEXT,                       -- optional static host/ip
  token_enc       BLOB,                       -- AES-GCM(token) with TANKCTL_SECRET_KEY
  enrolled_at     INTEGER,
  fw_version      TEXT,
  schema_ver      INTEGER,
  boot_id         INTEGER,
  last_seen       INTEGER,
  alert_overrides TEXT,                       -- JSON: per-tank thresholds (temp_min, temp_max, offline_for_s…)
  created_at      INTEGER NOT NULL
);

CREATE TABLE enrollments (
  code        TEXT PRIMARY KEY,               -- 8 chars base32
  tank_id     TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);

CREATE TABLE config_revs (
  tank_id    TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  rev        INTEGER NOT NULL,
  hash       TEXT NOT NULL,
  doc        TEXT NOT NULL,                   -- canonical JSON
  author     TEXT NOT NULL,                   -- 'admin', 'template:<name>', 'adopt', 'migration'
  note       TEXT,
  created_at INTEGER NOT NULL,
  applied_at INTEGER,                         -- when device confirmed this rev
  PRIMARY KEY (tank_id, rev)
);
CREATE INDEX idx_config_revs_hash ON config_revs(tank_id, hash);

CREATE TABLE tank_intent (                    -- pointer to the current intended rev
  tank_id TEXT PRIMARY KEY REFERENCES tanks(id) ON DELETE CASCADE,
  rev     INTEGER NOT NULL
);

CREATE TABLE samples (                        -- one a minute: the mean of the live readings, or backfill
  tank_id TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  ts      INTEGER NOT NULL,
  temp_c  REAL, tds_ppm REAL,
  flags   INTEGER NOT NULL DEFAULT 0,         -- bit0 temp invalid, bit1 tds invalid, bit2 backfilled
  PRIMARY KEY (tank_id, ts)
) WITHOUT ROWID;

CREATE TABLE samples_5m (
  tank_id TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  ts      INTEGER NOT NULL,                   -- bucket start
  n       INTEGER NOT NULL,
  temp_min REAL, temp_avg REAL, temp_max REAL,
  tds_min  REAL, tds_avg  REAL, tds_max  REAL,
  PRIMARY KEY (tank_id, ts)
) WITHOUT ROWID;

CREATE TABLE samples_1h ( LIKE samples_5m );  -- same shape (written via explicit CREATE in migration)

CREATE TABLE relay_log (                      -- relay state changes (for timelines & on-time stats)
  tank_id TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  ts      INTEGER NOT NULL,
  relay   TEXT NOT NULL,
  on_     INTEGER NOT NULL,
  reason  TEXT NOT NULL,
  PRIMARY KEY (tank_id, ts, relay)
) WITHOUT ROWID;

CREATE TABLE device_events (
  id       INTEGER PRIMARY KEY,
  tank_id  TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  boot_id  INTEGER,
  seq      INTEGER,
  ts       INTEGER NOT NULL,
  type     TEXT NOT NULL,
  data     TEXT,
  UNIQUE (tank_id, boot_id, seq)
);
CREATE INDEX idx_device_events_tank_ts ON device_events(tank_id, ts DESC);

CREATE TABLE hub_events (                     -- hub-originated: device_online/offline, alert_fired, rollout_*…
  id INTEGER PRIMARY KEY, tank_id TEXT, ts INTEGER NOT NULL, type TEXT NOT NULL, data TEXT
);
CREATE INDEX idx_hub_events_ts ON hub_events(ts DESC);

CREATE TABLE audit (
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL,                       -- 'config.push','override.start','rearm','reboot','ota.start',…
  tank_id TEXT, detail TEXT                   -- JSON
);
CREATE INDEX idx_audit_ts ON audit(ts DESC);

CREATE TABLE alert_rules (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,   -- see §7
  tank_id TEXT,                               -- NULL = all tanks
  params TEXT NOT NULL,                       -- JSON
  severity TEXT NOT NULL DEFAULT 'warning',   -- info|warning|critical
  cooldown_s INTEGER NOT NULL DEFAULT 600,
  enabled INTEGER NOT NULL DEFAULT 1,
  notify_targets TEXT                         -- JSON list of notify_targets.id; NULL = all
);

CREATE TABLE alert_state (
  rule_id INTEGER NOT NULL, tank_id TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,                        -- ok|pending|firing
  since INTEGER NOT NULL, last_notified INTEGER, detail TEXT,
  PRIMARY KEY (rule_id, tank_id, subject)
);

CREATE TABLE notify_targets (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,   -- ntfy|webhook
  config_enc BLOB NOT NULL,                   -- url/topic/token encrypted
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE dismissals (
  tank_id TEXT, issue_key TEXT NOT NULL, issue_type TEXT, ts INTEGER NOT NULL,
  PRIMARY KEY (tank_id, issue_key)
);
CREATE TABLE warning_acks (
  tank_id TEXT NOT NULL, code TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (tank_id, code)
);

CREATE TABLE water_schedules (
  id INTEGER PRIMARY KEY,
  tank_id TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('weekly','custom','interval')),
  days_mask INTEGER,                          -- weekly: bit0=Mon..bit6=Sun
  date TEXT,                                  -- custom: YYYY-MM-DD
  interval_days INTEGER, anchor_date TEXT,    -- interval: every N days from anchor
  time_local TEXT NOT NULL,                   -- HH:MM
  notes TEXT, enabled INTEGER NOT NULL DEFAULT 1,
  notify_24h INTEGER NOT NULL DEFAULT 1, notify_1h INTEGER NOT NULL DEFAULT 1, notify_on_time INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE water_changes (                  -- completion records (replaces boolean `completed`)
  id INTEGER PRIMARY KEY, schedule_id INTEGER REFERENCES water_schedules(id) ON DELETE SET NULL,
  tank_id TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  scheduled_for INTEGER, completed_at INTEGER NOT NULL, volume_pct REAL, notes TEXT
);

CREATE TABLE water_reminders_sent (
  schedule_id INTEGER NOT NULL, occurrence TEXT NOT NULL, kind TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY (schedule_id, occurrence, kind)
);

CREATE TABLE water_tests (
  id INTEGER PRIMARY KEY,
  tank_id TEXT NOT NULL REFERENCES tanks(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  ph REAL, ammonia REAL, nitrite REAL, nitrate REAL, tds REAL, kh REAL, gh REAL, notes TEXT
);
CREATE INDEX idx_water_tests ON water_tests(tank_id, ts DESC);

CREATE TABLE firmware_images (
  id INTEGER PRIMARY KEY, version TEXT NOT NULL UNIQUE, filename TEXT NOT NULL,
  size INTEGER NOT NULL, sha256 TEXT NOT NULL, sig TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'esp32',
  notes TEXT, uploaded_at INTEGER NOT NULL
);
CREATE TABLE rollouts (
  id INTEGER PRIMARY KEY, image_id INTEGER NOT NULL REFERENCES firmware_images(id),
  state TEXT NOT NULL,                        -- planned|canary|rolling|paused|done|aborted
  policy TEXT NOT NULL,                       -- JSON: canary tank, wave size, window, pause_on_fail
  created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE TABLE rollout_items (
  rollout_id INTEGER NOT NULL REFERENCES rollouts(id) ON DELETE CASCADE,
  tank_id TEXT NOT NULL, wave INTEGER NOT NULL, state TEXT NOT NULL,   -- pending|updating|verified|failed|rolled_back|skipped
  error TEXT, started_at INTEGER, finished_at INTEGER,
  PRIMARY KEY (rollout_id, tank_id)
);

CREATE TABLE templates (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, doc TEXT NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);       -- admin hash, retention, timezone, etc.
CREATE TABLE sessions (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, ua TEXT);
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
```

(`samples_1h` shown with `LIKE` shorthand; the migration spells the columns out as SQLite has no `CREATE TABLE … LIKE`.)

### 5.3 Migrations
Numbered SQL files in `hub/migrations/`; a ~40-line runner applies unapplied files in order inside a transaction at startup and records them in `schema_migrations`. Forward-only; downgrades via backup restore. A boot-time check refuses to start if the DB is *newer* than the code.

### 5.4 Retention and rollups (jobs/rollup.py, every 5 min, off the writer path)

| Table | Resolution | Retention |
|-------|-----------|-----------|
| `samples` | 1 min (mean of the 10 s live readings, or backfilled) | 7 days |
| `samples_5m` | 5 min | 400 days |
| `samples_1h` | 1 h | forever |
| `relay_log` | per change | 400 days |
| `device_events` | per event | 180 days |
| `hub_events` | per event | 180 days |
| `audit` | per action | 2 years |
| `water_tests`, `water_changes` | per record | forever |

Rollup is idempotent: compute buckets for closed windows, `INSERT OR REPLACE`; deletion only after the covering rollup exists. Estimated size: 7 d × 8 640 rows × ~40 B ≈ 2.4 MB/tank raw; 5-min year ≈ 105 k rows × 56 B ≈ 6 MB/tank; hourly decade ≈ 5 MB/tank. 20 tanks ≈ 300 MB over several years.

Query path for charts: choose resolution from the requested span (≤ 6 h raw, ≤ 7 d 5-min [or raw downsampled], ≤ 400 d 5-min/1h, else 1 h); server returns ≤ 1 000 points by LTTB downsampling.

## 6. Configuration management

### 6.1 Intended config and revisions
- `config_revs` is append-only history; `tank_intent.rev` points at the current intended revision.
- **Editing**: `PUT /api/v1/tanks/{id}/config {doc, note}` → hub validates with generated models (+ semantic rules mirroring the device's, including hard limits) → writes `config_revs` with `rev = max(hub_rev, device_rev) + 1` → updates intent → queues push to the tank → returns `202 {rev, state:"pending"}`; WS event `config_pending`, then `config_applied` when the device confirms (`state.config.rev == rev` and hash equal).
- **Push failure** (422 from device): hub marks the rev `rejected` with the device's pointers and surfaces them in the UI; intent rolls back to the last applied rev (UI shows a diff of what the device refused).
- **Rate limiting**: debounced per tank (500 ms) so rapid UI edits coalesce; hub enforces ≤ 12 writes/hour per tank itself so the device limit is never the first line.
- **Config diff**: UI shows structural diff vs. the applied rev (`jsondiff` on canonical docs).

### 6.2 Drift handling (during SYNCING, and periodically every 5 min while online)
| Device vs intent | Meaning | Action |
|------------------|---------|--------|
| same hash | in sync | none |
| device rev < intent rev (or rev 0) | pending / device lost config | push intent |
| device rev == intent rev, hash differs | impossible unless tampering/bug | alert `config_hash_mismatch`; push intent with rev+1 |
| device rev > intent rev | changed out-of-band (curl/device UI/another hub) | **do not overwrite**: mark `drift: device_ahead`, store it as a candidate rev with author `device`, ask admin to **Adopt** (make intent) or **Overwrite** (push intent as rev+1) |
| device has no `rev` knowledge (fresh) | newly enrolled | push intent (template defaults) |

### 6.3 Templates and bulk apply
`templates` holds reusable partial configs (schedule windows, relay sets, tz). "Apply template to tanks A,B,C" creates new revs for each with `author=template:<name>`; per-tank fields (`device.id`, GPIOs if different) are preserved per a declared merge policy (UI shows the resulting diff before confirming).

### 6.4 Relay presets (replaces v1 `/relay-presets` and `relay_type`)
Hub serves `GET /api/v1/presets/relays` → `{kinds: {light:{default_gpio:26, contact:"NO", fail_safe:"off", ceiling_rule:"window+1800"}, pump:{…contact:"NC", fail_safe:"on", ceiling:null}, co2:{…}, heater:{…}}, allowed_gpio:[…]}`. This is static data owned by the hub and derived from the same constants as the firmware hard limits (generated into the contract).

### 6.5 Derived ceilings
When a relay's schedule changes through the hub UI, the hub proposes `ceiling_s = longest_window_seconds + grace` with `grace = 1800` for `light`, `3600` for `co2`, `heater` ceilings supplied explicitly by the user (no auto), `pump` null. The user can edit the proposal; the device still enforces hard limits.

### 6.6 Config-as-code
`GET /api/v1/tanks/{id}/config/export` → JSON file; `tankctl` CLI (`tools/tankctl.py`) supports `apply tank1.json`, `diff`, `adopt`. `config_revs` retained so rollbacks are `POST …/config/revert {rev}` (creates a new rev with that doc).

## 7. Alert engine

### 7.1 Rule types

| Type | Params | Condition | Default rule (parity with v1) |
|------|--------|-----------|-------------------------------|
| `device_offline` | `for_s` (60) | tank `offline` for ≥ `for_s` | critical; resolves on online ("✅ back online") |
| `temp_range` | `min_c`, `max_c`, `for_s` (30) | valid temp outside range | warning; defaults 20/30 °C, per-tank override from tank thresholds (v1 default 22/30) |
| `tds_range` | `min`, `max`, `for_s` | valid TDS outside | off by default |
| `sensor_invalid` | `sensor`, `for_s` (120) | `valid=false` | warning |
| `relay_on_too_long` | `relay`, `max_s` | relay on longer than expected | off by default |
| `relay_state_change` | `relay`, `to` | relay turned on/off (informational) | info; parity with v1 "lights on/off" alerts, **off by default** |
| `cutoff_tripped` | — | any `cutoff_tripped` event | critical |
| `time_untrusted` | `for_s` (300) | `time.trusted=false` | warning |
| `config_invalid` / `config_hash_mismatch` | — | `config.valid=false` / mismatch | warning |
| `boot_loop` | `n` (3), `window_s` (300) | reboots in window | warning |
| `wifi_weak` | `rssi` (−80), `for_s` | RSSI below threshold | info |
| `firmware_failed` | — | OTA failed/rolled back | warning |
| `water_change_due` | `kind` (24h|1h|on_time) | from water module (§9) | per schedule prefs |
| `device_warning` | `code?` | device `warning` event | warning |

### 7.2 Evaluation
- Event-driven on ingest (state/sample/event) **and** a 15 s timer for time-based conditions (`for_s`, offline).
- State machine per `(rule, tank, subject)`: `ok → pending (condition true) → firing (held ≥ for_s) → ok (condition false for `resolve_s`, default 30 s)`. Notifications: on entering `firing`; re-notify while firing every `cooldown_s` (default 600 s, v1 parity) at most; on resolve send a recovery notice if the rule has `notify_on_resolve` (default true for `device_offline`, `temp_range`).
- Dedupe key = `(rule_id, tank_id, subject)`.
- Dismissals/acks: a dismissed issue_key suppresses UI banners but not notifications; an acked device warning (`warning_acks`) suppresses re-notification of that code until it resolves.
- Alert evaluation is pure and unit-tested with time injected.

### 7.3 Notification delivery (notify/)
- **ntfy**: `POST {server}/{topic}` with headers `Title`, `Priority` (1–5 by severity), `Tags`; optional bearer/basic auth; default server `https://ntfy.sh`, configurable to a self-hosted instance. Retries 3× exponential; failures logged to `hub_events` (`notify_failed`).
- **Webhook**: JSON POST `{tank_id, rule, severity, state, message, ts}`; HMAC-SHA256 signature header `X-TankCtl-Signature` if a secret is configured.
- Target config encrypted at rest (secret key env).
- Per-target rate limit: 30 messages / 10 min with a summarising "N more suppressed" message.
- Test endpoint `POST /api/v1/notify/targets/{id}/test`.
- A target of kind `webpush` is a browser's push subscription (`GET /api/v1/push/key` gives the VAPID key). The app's service worker shows the alert with an Acknowledge button; a subscription the push service reports gone is removed.

## 8. Fleet operations

### 8.1 Firmware image store
Admin uploads a signed image (`.bin` + `.sig`) or CI pushes via API token. Hub verifies the ECDSA P-256 signature with the release public key *before* storing (never distribute unverified images), stores under `/data/firmware/<version>/`, serves via `GET /fw/<version>/tankctl-esp32.bin` (HTTP, Range supported, no auth but unguessable path + the device's signature check; optional per-rollout token query param).

### 8.2 Rollout state machine
```
planned → canary (1 tank) → verify(≥10 min healthy, no new warnings) → rolling (waves of N) → done
                                │ failure at any item                      │ pause_on_fail → paused (admin: resume/abort)
```
- Policy (JSON): `canary_tank`, `wave_size` (default 2), `window` (e.g. `03:00–05:00` local; outside the window rollout waits), `pause_on_fail` (true), `require_no_heater_active` (true: skip tanks with a `heater` relay currently on, retry later), `verify_s` (600).
- Item flow: `POST /api/v1/ota` to tank → poll `GET /ota` and events → expect reboot, `boot_id` change, `fw` equals target, `state.health` healthy for `verify_s` → `verified`; device `ota_rolled_back` or timeout (15 min) → `failed`.
- All actions audited. Concurrency: one tank updating at a time in the same wave unless `wave_size`>1.

### 8.3 Fleet view data
`GET /api/v1/fleet` → per tank `{fw, schema, capabilities, last_boot, config_rev, intent_rev, drift, rssi, uptime}`.

### 8.4 Compatibility gate
Before any push the hub checks `schema`/`capabilities` from `/info`. Down-conversion drops unsupported *optional* fields and warns in the UI; unsupported *required* semantics block the push with "Update firmware to ≥ X".

## 9. Water module (D15)

- **Schedules** (parity with v1 weekly/custom/interval): expanded to concrete occurrences in `APP_TIMEZONE` (hub setting, default from env). Interval schedules anchor on `anchor_date`.
- **Reminder job** (every 60 s): for each enabled schedule's next occurrence compute `{day_before: occ−24 h, hour_before: occ−1 h, on_time: occ}`; send once per `(schedule, occurrence, kind)` using `water_reminders_sent` (idempotent across restarts; catches up reminders missed within the last 10 min after downtime but never sends stale ones older than 10 min).
- **Completion**: `POST /water/changes {schedule_id?, scheduled_for?, completed_at, volume_pct, notes}`. Completing marks the occurrence done and suppresses further reminders for it; recurring schedules continue automatically (v1's boolean `completed` blocking future reminders is intentionally dropped).
- **Test log**: `water_tests`; UI shows trends and the bands (pH 6.5–7.5 safe, 6.0–8.0 caution; ammonia/nitrite 0 safe, ≤ 0.25/0.5 caution; nitrate ≤ 20 safe, ≤ 40 caution; TDS 150–300 safe, 100–400 caution — same defaults as v1, stored in `settings` so users can adjust per tank/species).
- Hub-side TDS reading from the probe and the manual `tds` test value are distinct series.

## 10. Hub REST API (browser-facing)

Base `/api/v1`, JSON, cookie session auth (`Set-Cookie: tc_session; HttpOnly; SameSite=Lax; Secure when HTTPS`), CSRF protection via `X-TankCtl-CSRF` header equal to a value the SPA reads from `/auth/me`. API tokens (`Authorization: Bearer hub_…`) supported for CLI/CI.

| Area | Method + path | Notes |
|------|---------------|-------|
| Auth | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/password`, `POST /auth/setup-skipped` (hides the first-run checklist for the user in every browser; `/auth/me` reports it) | argon2id; login rate limit 5/min/IP |
| Tanks | `GET /tanks`, `POST /tanks` (creates pending tank + enrollment code), `GET /tanks/{id}`, `PATCH /tanks/{id}` (name, location, icon, description, address, alert overrides), `DELETE /tanks/{id}` (soft: disables; `?purge=true` deletes history) | |
| Enrollment | `POST /enroll` (**device-facing**, unauthenticated, code-gated) | see 04 §11 |
| State | `GET /tanks/{id}/state` | memory-served; includes connectivity status + staleness |
| Config | `GET /tanks/{id}/config` (intent + applied + drift), `PUT /tanks/{id}/config`, `GET /tanks/{id}/config/revs`, `POST …/config/revert`, `POST …/config/adopt`, `POST …/config/overwrite`, `GET …/config/export` | |
| Overrides | `POST /tanks/{id}/relays/{name}/override {state, ttl_s | until:"next_edge"|"duration"}`, `DELETE …`, `POST …/rearm`, `POST /tanks/{id}/reboot`, `POST /tanks/{id}/time/sync` | proxied through the tank task; returns the device's resulting relay state |
| History | `GET /tanks/{id}/history?metric=temp,tds&from&to&max_points`, `GET /tanks/{id}/relay-log?from&to` | |
| Events | `GET /events?tank&type&limit` (merged device+hub), `GET /tanks/{id}/events`, `GET /events/types` | |
| Week summary and photo | `GET /tanks/{id}/week` (feeds, on-time per relay, offline time over 7 days), `GET\|PUT\|DELETE /tanks/{id}/photo` | photo is a JPEG up to 600 kB, shrunk by the page before upload, kept in the database |
| Alerts | `GET/POST/PATCH/DELETE /alerts/rules`, `GET /alerts/active`, `POST /alerts/{rule}/{tank}/ack`, `POST /dismissals`, `GET/POST /warnings/acks` | |
| Notify | `GET/POST/PATCH/DELETE /notify/targets`, `POST …/test` | |
| Water | `GET/POST /tanks/{id}/water/schedules`, `PUT/DELETE …/{sid}`, `POST /tanks/{id}/water/changes`, `GET …/changes`, `GET/POST /tanks/{id}/water/tests`, `GET /water/upcoming` | |
| Templates | `GET/POST/PUT/DELETE /templates`, `POST /templates/{id}/apply {tank_ids, dry_run}` | |
| Fleet | `GET /fleet`, `POST /firmware/images`, `GET /firmware/images`, `POST /rollouts`, `GET /rollouts/{id}`, `POST /rollouts/{id}/{pause,resume,abort}` | |
| Presets | `GET /presets/relays` | |
| Settings | `GET/PATCH /settings` (timezone, retention, water bands, hub URL for enrollment) | |
| Audit | `GET /audit` | |
| Meta | `GET /healthz` (unauth, 200 when DB + manager OK), `GET /metrics` (token or LAN), `GET /openapi.json` | |
| Live | `WS /ws` | below |

### Browser WebSocket (`/ws`)
Cookie-authenticated. Server → client messages `{type, tank_id?, ts, data}` with types: `hello` (list of tanks + connectivity), `tank_status`, `relay`, `sample`, `event`, `config_pending|config_applied|config_rejected`, `alert_firing|alert_resolved`, `rollout`, `water_reminder`. Client → server: `sub {tanks:[…]}` (filter), `ping`. Server drops `sample` messages for clients that fall behind (bounded queue 100) but never `relay`/`alert`. The SPA keeps polling fallback (30 s) when the socket is down.

## 11. Optional bridges (D20)

- **Prometheus**: hub `/metrics` includes per-tank gauges (`tankctl_hub_tank_up`, last temp/tds, relay on) and hub internals (db size, write queue depth, rollup lag, alert eval ms). Optionally proxies each device's `/metrics` with a `tank` label.
- **MQTT / Home Assistant**: if `MQTT_URL` is set, the hub publishes retained state and HA discovery payloads (`sensor`, `switch` per relay) under `tankctl/<id>/…` and subscribes to `tankctl/<id>/relay/<name>/set` (payload `on|off`, optional `ttl`). Writes map to the same override API, with an HA-specific default TTL (1 h) so HA automations can't leave a latched manual state. The broker is **not** required and is never on the safety path.

## 12. Background jobs

| Job | Period | Notes |
|-----|--------|-------|
| `sample_flush` | 1 s | Batch insert |
| `rollup` | 5 min | 5-min and hourly buckets, then purge per retention |
| `alert_tick` | 15 s | Time-based rule transitions |
| `drift_check` | 5 min per online tank | |
| `water_reminders` | 60 s | |
| `rollout_runner` | 10 s | Advances rollouts |
| `backup` | daily 03:30 | SQLite online backup → `/data/backups/hub-YYYYMMDD.db`, keep 14 |
| `session_gc`, `enrollment_gc` | hourly | |
| `ntp_check` | 6 h | Warn if hub clock differs from device by > 60 s (device `time.utc` vs hub time) |

All jobs are plain asyncio tasks created in lifespan with jittered intervals; each wraps exceptions, logs, and increments a failure counter exposed in metrics.

## 13. Configuration (env)

| Var | Default | Notes |
|-----|---------|-------|
| `TANKCTL_DATA_DIR` | `/data` | DB, backups, firmware |
| `TANKCTL_SECRET_KEY` | required | 32 bytes base64; encrypts tokens/targets |
| `TANKCTL_ADMIN_PASSWORD` | — | one-time bootstrap; stored as argon2id hash then ignored |
| `TANKCTL_TZ` | `Asia/Kolkata` | Water reminders, default for new tanks |
| `TANKCTL_HUB_URL` | autodetect | Advertised for enrollment/OTA URLs |
| `TANKCTL_PUBLIC_KEY` | built in | ECDSA P-256 release public key for image verification |
| `TANKCTL_NTFY_URL` | `https://ntfy.sh` | Default for new ntfy targets |
| `TANKCTL_MQTT_URL` | — | Enables HA bridge |
| `TANKCTL_LOG_LEVEL` | `INFO` | JSON logs |
| `TANKCTL_METRICS_OPEN` | false | |

## 14. Failure behavior of the hub itself

- DB write failure: ingest continues in memory, retries with backoff, `hub_degraded` banner; devices unaffected.
- Out-of-disk: rollup/purge triggers early; alert `hub_disk_low` at 90 %.
- Crash/restart: all state reconstructed from DB + device resync (idempotent), no queued work lost except unsent notifications (outbox table `notify_outbox` retries on boot: add in migration 002 if durable delivery is required — noted as hardening).
- Clock skew: hub uses its own clock only for hub-authored records; device-authored records use device UTC (validated against hub time ± 24 h, else flagged `ts_suspect`).
