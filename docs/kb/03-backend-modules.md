# 03 — Backend Module Map

All paths under `src/`. Sizes are approximate lines.

## Entry points

| File | Role |
|------|------|
| `main.py` | Thin entry: runs `src.api.main` app with uvicorn (`python -m src.main`) |
| `api/main.py` (195) | `create_app()`, lifespan startup/shutdown ([02](02-architecture.md)), CORS `allow_origins=["*"]`, router registration |
| `config/settings.py` (131) | Env-driven dataclasses: `mqtt, database, timescale, api, scheduler, alerts, app` + `log_level`, `fcm_service_account_json`, `fcm_project_id`. Read at import time (no reload) |

## API (`api/routes/`)

| File | Router prefix | Responsibility |
|------|---------------|----------------|
| `devices.py` (670) | `/devices` | CRUD, shadow GET/PUT, light schedule, metadata, detail aggregate, water schedules, warning acks |
| `commands.py` (302) | `/devices` | Generic command, light, pump, reboot, request-status, history |
| `relay_config.py` (366) | `/devices` | Per-device relay CRUD + push-config to device |
| `telemetry.py` (264) | `/devices` | Telemetry query, per-metric, hourly summary |
| `events.py` (172) | `/events` | Event log, per-device log, types, dismissals |
| `push_token.py` (80) | `/mobile` | FCM token register/list/delete |
| `live.py` (24) | — | `WS /ws` |
| `health.py` (44) | — | `/health`, `/` |
| `_errors.py` | — | `raise_500(logger, event, detail=..., **ctx)` helper |
| `../schemas.py` (568) | — | All Pydantic request/response models |

## Services (`services/`)

| Service | Owns |
|---------|------|
| `DeviceService` (504) | Register/delete device, heartbeat → status, health sweep, thresholds, metadata, detail aggregate, warning acks, water-schedule CRUD passthrough. Provisions MQTT creds and default schedule/relays on register. `delete_device` removes light schedule (+ scheduler jobs), commands, events, shadow, device row and telemetry. It does **not** remove relay config, water schedules, push tokens, warning acks, or the device's Mosquitto `passwd`/ACL entries ([10](10-known-issues-and-gaps.md)) |
| `ShadowService` (286) | `reconcile_shadow`, `handle_reported_state` (merge + change events), `set_desired_state` (merge + version++) |
| `CommandService` (311) | `send_command` (validate → version → persist → publish → mark sent → event), history, mark executed/failed. Relay validation: command `set_<name>` / `set_relay_<name>` requires `value in {on, off}` and `<name>` in the device's relay config |
| `TelemetryService` (221) | Normalise + store + publish `telemetry_received`; query + hourly summary |
| `SchedulingService` (356) | Light schedule CRUD + APScheduler cron registration + immediate apply + cutoff ceiling recompute |
| `RelayConfigService` (473) | Default relays, validate (pin range, duplicates), CRUD, `push_config_to_device` |
| `AlertService` (148) | Event-driven FCM alerts: offline/online, light state, temp high/low; per-key cooldown (`ALERT_MIN_INTERVAL_SECONDS`, 600 s); clears cooldown when temp returns in range |
| `PushNotificationService` (113) | FCM HTTP v1 (`fcm.googleapis.com/v1/projects/{id}/messages:send`) with service-account OAuth; `broadcast_fcm` sends to every token stored for a device; token upsert/remove helpers |
| `WaterScheduleReminderService` (208) | Pure-ish: "which reminders are due now" + notification text |
| `_errors.py` | `log_on_error` context manager |

## Domain (`domain/`)

`Device` (+ `WaterSchedule` dataclass), `DeviceShadow` (`is_synchronized`, `get_delta`, `update_desired` merges not replaces, `update_reported` merges), `Command` + `CommandStatus` (`pending, sent, executed, failed, timeout`), `LightSchedule` (`is_light_on_at` handles midnight wrap), `RelayConfig` (validates on construct), `Event` + factory helpers.

Shadow semantics worth remembering: `is_synchronized()` is true when `desired` is empty or every desired key equals reported; **extra keys in reported are ignored**. `get_delta()` returns only the desired values that differ.

## Repository (`repository/`)

`DeviceRepository` + `DeviceShadowRepository` (device_repository.py), `CommandRepository` + `TelemetryRepository` (both in telemetry_repository.py, 565 lines), `LightScheduleRepository`, `WaterScheduleRepository`, `RelayConfigRepository`, `DevicePushTokenRepository`. Shadow `desired`/`reported` are stored as JSON **text** columns and (de)serialised in the repo.

## Infrastructure

| Module | Role |
|--------|------|
| `db/database.py` | Engines (ops + Timescale), `init_db`, `get_session`, `get_timescale_session`, `get_db` dependency |
| `db/models/__init__.py` | 11 SQLAlchemy models ([04](04-data-model.md)) |
| `mqtt/mqtt_client.py` | paho client wrapper; `MessageHandler` ABC; channel→handlers registry; JSON decode; QoS from settings (1) |
| `mqtt/handlers.py` | `TelemetryHandler`, `ReportedStateHandler`, `HeartbeatHandler`, `DeviceStatusHandler` |
| `mqtt/mqtt_topics.py` | Topic builders and wildcard subscriptions |
| `mqtt/broker_credentials.py` | `mosquitto_passwd` via scratch copy, ACL append, `docker` SDK SIGHUP |
| `scheduler/scheduler.py` | `TankCtlScheduler` (BackgroundScheduler, tz = APP_TIMEZONE): `reconcile_shadows` (10 s), `check_device_health` (30 s), `check_water_reminders` (60 s) |
| `events/event_publisher.py` | In-proc pub/sub |
| `events/event_store.py` | `EventStore.store_event/get_events/get_device_events`; `event_store_handler` is the bus subscriber. "Dismissals" are just `attention_dismissed` events written by `POST /events/dismissals` |
| `events/websocket_manager.py` | Client set + bounded queue + broadcast |

## Utils

`logger.py` (structlog-style key/value logging; event name first), `datetime_utils.py` (`now_in_app_timezone`, `isoformat_in_app_timezone`), `firebase_credentials.py` (resolve/validate FCM service-account JSON; see `FIREBASE_CREDENTIALS_SECURITY.md`).

## Conventions

- Log events are `snake_case` identifiers + kwargs: `logger.info("shadow_delta_command_sent", device_id=..., ...)`.
- Errors: routes use `raise_500`; services log then re-raise; repositories have `_errors.py` helpers.
- Sessions are injected into services (`Service(session)`), defaulting to a fresh session if omitted.
- New code style for this repo (per `CLAUDE.md`): smallest working diff, stdlib/native first.
