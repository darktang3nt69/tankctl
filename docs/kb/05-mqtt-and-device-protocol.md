# 05 — MQTT and Device Protocol

Authoritative sources: `src/infrastructure/mqtt/*`, `firmware/esp32/tankctl_esp32.ino`, `firmware/esp32/MQTT_PROTOCOL_v2.0.md`. This page notes where they differ.

## Broker and auth

- Mosquitto, listeners `1883` (mqtt) and `9001` (websockets). `allow_anonymous false`; `password_file` and `acl_file` live in `mosquitto-auth/` (bind-mounted into both broker and backend; `passwd`/`acl` are gitignored, `*.example` committed).
- Backend user: `MQTT_USERNAME/MQTT_PASSWORD` → ACL `topic readwrite #`.
- Device user: `username = device_id`, password generated at registration and shown once; ACL `topic readwrite tankctl/<device_id>/#` (can only touch its own subtree).
- Provision flow: backend runs the real `mosquitto_passwd` against a scratch copy, writes bytes back in place (Docker Desktop bind-mount chmod quirk), appends ACL stanza, `docker.from_env().containers.get(MQTT_BROKER_CONTAINER_NAME).kill("SIGHUP")`. Requires `/var/run/docker.sock` mounted into the backend (root-equivalent on host — see [10](10-known-issues-and-gaps.md)).
- Firmware reads credentials from `firmware/esp32/secrets.h` (not committed).

## Topics

`tankctl/{device_id}/{channel}` — `device_id` is the 2nd segment, channel the 3rd.

| Channel | Direction | QoS/retain | Payload | Backend handler |
|---------|-----------|-----------|---------|-----------------|
| `command` | backend → device | QoS1, not retained | `{"command","value"?,"version", ...metadata}` | — |
| `config` | backend → device | QoS1, **retained** | relay config (see mismatch below) | — |
| `reported` | device → backend | | `{"<relay>":"on\|off", ...}` | `ReportedStateHandler` |
| `telemetry` | device → backend (every 10 s) | | `{"temperature":f,"tds"?:f,"pressure"?:f}` | `TelemetryHandler` |
| `heartbeat` | device → backend (every 30 s) | | `{"status":"online\|time_unknown","uptime_ms","rssi","wifi"?, "firmware_version","chip","free_heap"}` | `HeartbeatHandler` |
| `status` | device → backend | | `{"event":"warning\|error","code","message"}` | `DeviceStatusHandler` → `device_warning` event |

Backend subscribes to `tankctl/+/{telemetry,reported,heartbeat,status}` on every (re)connect (`_on_connect`). Messages from unregistered devices are logged and dropped. `docs/LWT_IMPLEMENTATION.md` describes MQTT Last-Will for fast offline detection, but **neither firmware nor backend implements it** (no `setWill`; `DeviceStatusHandler` treats every `status` message as a warning event). Presence is derived from heartbeat age only.

## Commands

Backend builds `Command.to_mqtt_payload()` → `{...metadata, "version", "command", "value"?}` (metadata first so it can't overwrite version/command).

| Command | Sent by | Device handling |
|---------|---------|-----------------|
| `set_light` / `set_pump` | `/light`, `/pump`, shadow reconcile | dedicated handlers |
| `set_<relay>` e.g. `set_heater` | shadow reconcile, `/commands` | generic `handleSetNamedRelay` (fallback branch `strncmp(cmd,"set_",4)`) |
| `set_relay_<name>` | accepted by backend validator | backend strips `relay_`; firmware has `set_relay` with a `relay_name` field instead — **form mismatch**, not produced by the backend reconciler |
| `reboot_device` | `/reboot` | publishes final state, restarts |
| `request_status` | `/request-status` | **not handled by ESP32 firmware** (logs "Unknown command"); likely handled by legacy Arduino build |
| `set_schedule` | **never sent by backend** | firmware supports `{on_time, off_time}`; schedule normally arrives via HTTP pull, below |

Relay command validation (backend): value must be `on`/`off`, relay must exist in `device_relay_config`, else `ValueError` (→ route 500 today, see [10](10-known-issues-and-gaps.md)).

### Versioning / idempotency

- `version = latest_command_for_device.version + 1` (starting at 1). Stored in `commands.version`.
- Device keeps `lastCommandVersion`; command with `version <= last` is **ignored** silently. Consequence: if the device's counter is ahead (e.g. DB wiped, device not rebooted) commands are dropped until versions catch up.
- Reconciler gives each `set_<relay>` its own version for the same reason ([02](02-architecture.md) flow B).
- Execution ack is **inferred**, not explicit: when `reported[<relay>] == command.value` for a pending/sent `set_<relay>` command in the last 20, it is marked `executed` (`command_executed` event). Non-relay commands (`reboot_device`, `request_status`) never become `executed`; they stay `sent`.

## Shadow semantics

- `desired` is set by: UI `PUT /devices/{id}/shadow`, light schedule jobs, device registration (all relays `default_state`).
- `reported` is set by device `reported` messages (merge, not replace).
- Reconcile publishes a command per differing key. Missing-in-reported counts as different (`None != "on"`), so a brand-new device receives commands for every desired key as soon as it is `online`.
- Reconcile only runs from the scheduler for devices whose status is exactly `online`. A device in `time_unknown` is **skipped by the periodic job** (but still reconciled on its heartbeat/reported messages).
- Light state change events carry `_from_reconciliation: False` (set by the reported-handler path); `AlertService` skips events flagged `True`.

## Config push (`tankctl/{id}/config`) — payload shape mismatch

| | Shape |
|--|-------|
| Backend `push_config_to_device` publishes | `{"light": {relay_name, gpio_pin, active_level, default_state, fail_safe_default, cutoff_ceiling_seconds}, "pump": {...}}` (dict keyed by relay name) |
| ESP32 `handleConfigMessage` requires | `{"relays": [ {relay_name, gpio_pin, active_level, fail_safe_default?, cutoff_ceiling_seconds?}, ... ]}` and **rejects** payloads without a top-level `relays` array ("Missing 'relays' field") |

As read, a backend push is rejected by current ESP32 firmware; the device keeps its NVS/default config. This is the highest-value integration bug to verify on hardware (details in [10](10-known-issues-and-gaps.md)). Firmware limits: ≤10 relays, ≤1024 B payload, unique pins/names, GPIO 0–39, persisted to NVS `relays`.

## HTTP calls the device makes (not MQTT)

ESP32 firmware talks to the backend over plain HTTP using `REGISTRATION_SERVER/PORT`:
- `POST REGISTRATION_ENDPOINT` — self-registration attempt.
- `GET /devices/{id}/schedule` — `syncScheduleFromAPI()` at boot (after NTP) to fetch the light schedule and cache to NVS. This is how Layer 2 of the fail-safe stack gets its schedule.
So the API must be reachable from the device's network, unauthenticated.

## Legacy Arduino UNO R4 firmware

Single `light` relay on D4, DS18B20 on D6, TDS on A0, EEPROM config, local fallback scheduler, no multi-relay or fail-safe layers. Same topics and `set_light`/versioning. Treat as a different target; do not assume feature parity.

## Glossary

| Term | Meaning |
|------|---------|
| desired / reported | Intended vs actual relay state map |
| delta | Desired values that differ from reported |
| reconcile | Send commands to close delta |
| version | Per-device monotonically increasing command counter (not the shadow version) |
| shadow version | Counts `update_desired` calls |
| fail_safe_default | State a relay is forced to when clock/network can't be trusted |
| cutoff ceiling | Max continuous-on seconds enforced on-device |
| time_unknown | Device status when RTC/schedule untrusted |
| Layer 1–4 | RTC, local schedule engine, hard-cutoff watchdog, time_unknown |
