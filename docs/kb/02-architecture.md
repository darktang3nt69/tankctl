# 02 — Architecture

## Layering (convention-enforced, no framework boundary)

```
API routes (FastAPI)            src/api/routes/*, schemas.py
   ↓
Services (business logic)       src/services/*
   ↓
Domain (pure dataclasses)       src/domain/*
   ↓
Repository (SQLAlchemy access)  src/repository/*
   ↓
Infrastructure                  src/infrastructure/{db,mqtt,scheduler,events}
```

Rule: routes never touch MQTT or the DB session directly — they go through a service. In practice routes receive a `Session` via `Depends(get_db)` and hand it to a service; they don't query it themselves. Each layer has a `.instructions.md` (`src/api`, `src/domain`, `src/services`, `src/repository`, `src/infrastructure/mqtt`) written for Copilot but useful as layer contracts.

## Runtime topology (docker-compose)

```
 ESP32 / Arduino ──MQTT 1883──▶ Mosquitto ◀──MQTT──▶ Backend (FastAPI :8000)
   (per-device creds)             │  ▲ passwd/acl files          │   │   │
                                  │  └── shared bind mount ──────┘   │   │
                         WS 9001  │      SIGHUP via docker.sock ─────┘   │
                                  ▼                                      │
                            MQTTX Web :8083            Postgres :5432 ◀──┤ operational data
                                                       TimescaleDB :5433 ◀┘ telemetry
                                                       Grafana :3000 ──▶ TimescaleDB
 Browser ──HTTP/WS──▶ Backend  (tankctl-web served separately by Vite in dev)
 Backend ──HTTPS──▶ Firebase FCM (push)
```

Two logical databases: `tankctl` (operational, Postgres 15) and `tankctl_telemetry` (TimescaleDB, pg15). If both URLs are identical the code reuses one engine.

## Startup sequence (`src/api/main.py` lifespan)

1. `db.init_db()` — `Base.metadata.create_all` for 11 ORM tables; then runs `migrations/001_create_telemetry_table.sql` statement-by-statement against Timescale (creates extension; hypertable/retention/index failures are logged and tolerated).
2. `websocket_manager.start()` (asyncio queue + broadcast task).
3. Event wiring: `event_publisher.subscribe_all(event_store_handler)` (persist) and `subscribe_all(websocket_manager.enqueue_event)` (push); `AlertService` subscribed to `device_offline`, `device_online`, `telemetry_received`, `light_state_changed`.
4. `ensure_backend_credential()` — writes backend's own MQTT user to `passwd` + `user tankctl / topic readwrite #` to `acl`, SIGHUPs broker. Must precede connect because `allow_anonymous false`.
5. Register MQTT handlers (`telemetry`, `reported`, `heartbeat`, `status`) and `mqtt_client.connect()` — failure is **non-fatal**; paho `loop_start()` reconnects.
6. `TankCtlScheduler().start()` — 3 interval jobs.
7. `SchedulingService.load_all_schedules()` — re-registers per-device cron jobs for light schedules.

Note: `SCHEDULER_ENABLED` exists in settings/.env but `main.py` never reads it; the scheduler always starts.

## Event bus

`infrastructure/events/event_publisher.py` — synchronous in-process pub/sub keyed by event name (`subscribe`, `subscribe_all`). Publishers: services/handlers. Subscribers:

- `event_store_handler` → `events` table (also the source of the UI Alerts/History feed, `GET /events`).
- `websocket_manager.enqueue_event` → thread-safe hop into asyncio queue (maxsize 1000) → broadcast to every connected `/ws` client. Clients only receive; incoming text is ignored.
- `AlertService` → rate-limited FCM pushes.

Event names (`domain/event.py`): `device_registered`, `device_online`, `device_offline`, `command_sent`, `command_executed`, `command_failed`, `shadow_synchronized`, `shadow_drifted`, `telemetry_received`, `light_state_changed`, `relay_state_changed`, `scheduled_command_triggered`, `shadow_reconciliation_started`, `mqtt_connected`, `mqtt_disconnected`, `device_warning`, `attention_dismissed`.

## Key flows

### A. User toggles a relay (UI → device)

```
UI POST /devices/{id}/light|pump  or  /commands   (or PUT /devices/{id}/shadow)
  → CommandService.send_command
      validate relay exists in device_relay_config
      version = latest command version + 1
      INSERT commands(status=pending) → MQTT publish tankctl/{id}/command QoS1 → status=sent
      event command_sent
Device: version > last? → apply GPIO → publish tankctl/{id}/reported {"light":"on",...}
  → ReportedStateHandler: shadow.reported merge; reconcile; mark matching pending/sent
     `set_<relay>` commands executed (when reported[relay]==command.value)
     events: relay_state_changed, light_state_changed, shadow_synchronized, command_executed
  → WS fan-out to UI; UI sees ack (useCommandAck)
```

### B. Shadow reconciliation (self-healing)

`ShadowService.reconcile_shadow(device_id)` runs (1) every 10 s for **online** devices, (2) on every heartbeat, (3) right after every `reported`. If `desired != reported` for any key, it publishes `shadow_drifted` and sends one `set_<relay>` command per differing key, **skipping** any `(command, value)` already `pending`/`sent` in the last 20 commands. Each command gets its own fresh version (a shared version would make the device accept only the first — see comment in code).

### C. Light schedule

`SchedulingService` registers two APScheduler cron jobs per device (on_time / off_time) in `APP_TIMEZONE` that call `ShadowService.set_desired_state(device, {"light": state})` — i.e. the schedule edits **desired state**, the reconciler does delivery. On create/update it also applies the current state immediately and recomputes the light relay's hard-cutoff ceiling (`(off-on) % 86400 + 1800s` grace) and pushes relay config to the device ([06](06-fail-safe-relay-stack.md)).

### D. Presence

Heartbeat (device, every 30 s) or telemetry/reported → `DeviceService.handle_heartbeat` → status `online` (or `time_unknown` if the heartbeat says so), `last_seen`, rssi/uptime/firmware_version. Scheduler job every 30 s (`check_device_health`) flips devices to `offline` after `DEVICE_OFFLINE_TIMEOUT` (60 s) of silence and emits `device_offline` / `device_online`.

### E. Device registration

`POST /devices` → `DeviceService.register_device`:
generate `device_secret` + `mqtt_password` (password returned **once**, not stored in clear) → create device row (temp thresholds 22–30 °C default) → write Mosquitto `passwd` entry + ACL `user <id> / topic readwrite tankctl/<id>/#` + SIGHUP broker → create empty shadow → default light schedule 14:00–20:00 → default relays (`light` GPIO 4 fail-safe **off**; `pump` GPIO 12 fail-safe **on**, both active-LOW, default_state off) → seed shadow desired `{light: off, pump: off}` → `device_registered` event.

### F. Telemetry

Device publishes `tankctl/{id}/telemetry {temperature, tds?, pressure?}` → `TelemetryHandler` → reject unregistered device → `TelemetryService.store_telemetry` (temperature `0.0` is treated as "sensor invalid" and normalised to null; payload with no recognised metrics rejected) → insert row into Timescale `telemetry` → publish `telemetry_received` (always, even if all metrics normalised away, so the UI freshness indicator updates) → `AlertService` checks temperature thresholds. Handler also refreshes device heartbeat.

### G. Water-change reminders

Job every 60 s: load enabled+incomplete `water_schedules`, `WaterScheduleReminderService.get_due_reminders` returns `(schedule, day_before|hour_before|on_time)` pairs honoring `notify_24h/1h/on_time`, then FCM broadcast to all tokens registered for that device.

## Concurrency / sessions

- paho runs handlers on its own network thread; each handler opens its own short-lived SQLAlchemy session (`db.get_session()`), closes in `finally`.
- APScheduler `BackgroundScheduler` runs jobs in worker threads, each with its own session.
- Routes use `Depends(get_db)` per request.
- `AlertService` rate-limit state is an in-process dict (lost on restart; single-process assumption).
