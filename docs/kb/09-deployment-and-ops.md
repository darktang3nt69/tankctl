# 09 — Deployment, Config and Operations

## Stack (`docker-compose.yml`)

| Service | Image | Ports | Notes |
|---------|-------|-------|-------|
| `postgres` | postgres:15-alpine | 5432 | db `tankctl` |
| `timescaledb` | timescale/timescaledb:latest-pg15 | 5433→5432 | db `tankctl_telemetry` |
| `mosquitto` | eclipse-mosquitto | 1883, 9001 (WS) | `mosquitto.conf`, `./mosquitto-auth` mounted as dir (mosquitto_passwd needs writable dir) |
| `mqttx-web` | emqx/mqttx-web | 8083 | Browser MQTT debugging client |
| `grafana` | grafana/grafana | 3000 | provisioned datasource + `tankctl-telemetry-dashboard.json`; admin/admin by default |
| `backend` | built from `Dockerfile` | 8000 | env from `.env`; mounts `google-services.json` → `/app/firebase-service-account.json`, `mosquitto-auth`, **`/var/run/docker.sock`** |

Backend `depends_on` healthy postgres/timescale/mosquitto. Healthcheck: GET `/health` every 30 s. Broker healthcheck publishes with the default `tankctl/password` credentials (compose hardcodes them; keep in sync with `.env`).

## Bootstrapping a fresh checkout

```bash
cp .env.example .env
cp mosquitto-auth/acl.example mosquitto-auth/acl
cp mosquitto-auth/passwd.example mosquitto-auth/passwd   # see file; backend rewrites it on startup
# FCM: place Firebase service-account JSON at ./google-services.json (see FIREBASE_CREDENTIALS_SECURITY.md)
docker compose up -d
curl localhost:8000/health
```
`.env` hosts are Docker service names; for running the backend on the host (`python -m src.main`) change them to `localhost` and note the docker-socket SIGHUP + `mosquitto_passwd` binary will not be available outside the container (credential provisioning logs a warning and continues).

## Environment variables (`.env.example` + code)

API: `API_HOST, API_PORT, DEBUG` · MQTT: `MQTT_BROKER_HOST/PORT, MQTT_USERNAME/PASSWORD, MQTT_PASSWD_FILE, MQTT_ACL_FILE, MQTT_BROKER_CONTAINER_NAME` · Postgres: `POSTGRES_*` · Timescale: `TIMESCALE_*` · `APP_TIMEZONE` (default `Asia/Kolkata`; used by schedulers and water reminders) · Scheduler: `SCHEDULER_ENABLED` (**unused**), `DEVICE_OFFLINE_TIMEOUT` (60 s), `SHADOW_RECONCILIATION_INTERVAL` (10 s), `OFFLINE_DETECTION_INTERVAL` (30 s) · Alerts: `ALERTS_ENABLED, ALERT_MIN_INTERVAL_SECONDS (600), ALERT_TEMPERATURE_HIGH_C (30), ALERT_TEMPERATURE_LOW_C (20)` · FCM (code only, not in `.env.example`): `FCM_SERVICE_ACCOUNT_JSON`, `FCM_PROJECT_ID` · `LOG_LEVEL`.
Settings are read once at import.

## Database changes

- New tables from new ORM models appear automatically on next start (`create_all`).
- Changes to **existing** tables (new columns) need manual SQL; migrations are not tracked or ordered by a tool: `docker exec -i tankctl-postgres psql -U tankctl -d tankctl < migrations/0XX_*.sql`. Telemetry-side `ALTER`s (e.g. `014`) go to the `tankctl-timescaledb` container / `tankctl_telemetry` DB.
- Check filenames before adding a migration number; the folder has gaps (no 002–009, 011).

## Firmware build/flash

ESP32 firmware is built and flashed with the Arduino IDE/arduino-cli or PlatformIO (the old UNO R4 build/upload scripts were removed). It needs `firmware/esp32/secrets.h` (WiFi, MQTT user=device_id/password, server). Alternatively generate a pre-filled sketch from the web UI's Register Tank modal. ESP32 libraries: PubSubClient, ArduinoJson, OneWire, DallasTemperature, RTClib (+ built-in WiFi, Preferences, Wire). `#define WIFI_SSID/WIFI_PASSWORD/MQTT_SERVER/REGISTRATION_SERVER` sit in the `.ino` as placeholders; `secrets.h` (gitignored) holds MQTT credentials. Pinout and wiring: `firmware/esp32/PINOUT.md` (relay GPIO 4 / 12, DS18B20 GPIO 23, TDS GPIO 34, DS3231 SDA21/SCL22, status LED GPIO 2).

## Tools (`tools/`)

| Tool | Use |
|------|-----|
| `device_simulator.py` (+ `SIMULATOR_README.md`, `test_simulator.sh`) | Emulate N devices over MQTT (telemetry, heartbeat, commands, reported) with auth |
| `integration_test.py`, `reconciliation_demo.py`, `test_scheduling.py` | Manual end-to-end scripts against a running stack |
| `verify_mqtt_acl.py` | Prove per-device ACL isolation |
| `ws_monitor.py` | Tail `/ws` events |
| `validate_fcm_creds.py` | Check Firebase service account |
| `docker_verify.sh` | Stack sanity checks |
| `shadow-comm-*.mmd/png/gif` | Sequence/flow diagrams of the shadow protocol |

## Tests

```bash
pip install -r requirements.txt pytest
pytest tests/
pytest tests/test_shadow_reconciliation.py::ShadowServiceReconciliationTests::test_reconcile_shadow_sends_command_when_no_inflight_match
```
Files: `test_command.py`, `test_shadow_reconciliation.py`, `test_telemetry_service.py`, `test_fail_safe_relay_contract.py`, `test_phase5_multi_relay.py`, `test_water_schedule_multi_weekday.py`, `test_water_schedule_reminders.py` (bare pytest), `test_water_schedule_reminders_standalone.py`, `integration_test.py` (needs live stack; exclude when running unit suite). No CI, no lint/type config for Python. No firmware tests (explicit decision). Frontend: oxlint + `tsc -b` only. **Status of the suite at snapshot time is unknown (not run).**

## Observability

Structured key/value logs to stdout (`docker logs tankctl-backend`). Debug aids: MQTTX Web (8083), `tools/ws_monitor.py`, Grafana dashboard on telemetry, `GET /events` log.

## Operational risks to know

- Backend container has the Docker socket (host-root-equivalent).
- Default creds in compose/`.env.example` (`password`, Grafana `admin/admin`) — change for anything beyond a LAN.
- No API auth; expose only on a trusted network or behind a reverse proxy with auth.
- `mosquitto-auth/passwd` and `acl` are gitignored runtime state — back them up; losing them locks devices out (re-registering is the recovery path).
- Single backend process assumed (in-memory alert cooldowns, in-process event bus, APScheduler in-process jobs).
