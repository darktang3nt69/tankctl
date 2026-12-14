# 10 — Known Issues, Mismatches and Gaps

Found by reading the code on 2026-12-14. **Nothing here was reproduced at runtime** (no Python available, no hardware); each item cites where to verify. Ranked by how likely it is to hurt.

## High

1. **Relay-config push payload shape mismatch (backend ↔ ESP32).**
   `RelayConfigService.push_config_to_device` (`src/services/relay_config_service.py`) publishes a dict keyed by relay name; `handleConfigMessage` in `firmware/esp32/tankctl_esp32.ino` (~L1112) requires `{"relays":[...]}` and returns on "Missing 'relays' field". If confirmed on hardware, backend-computed light cutoff ceilings and relay edits never reach the device, silently weakening the fail-safe stack ([06](06-fail-safe-relay-stack.md)). Fix on either side (wrap payload as `{"relays":[...]}` is the smaller change) and add a contract test.

2. **No authentication anywhere on the API or WebSocket**, CORS `*`. Anyone on the network can register/delete devices, flip relays, read telemetry, or push relay config (including changing a ceiling or fail-safe default). Devices also call the API unauthenticated (`GET /devices/{id}/schedule`, registration POST), so adding auth must keep a path for them.

3. **Docker socket mounted into the backend** (`/var/run/docker.sock`) to SIGHUP Mosquitto. Combined with #2 an API bug becomes host compromise. Alternative: broker reload via Mosquitto's dynamic-security plugin or a tiny sidecar.

4. **Real WiFi credentials were once committed** in both firmware sources (current files hold placeholders; values remain in git history of `main`). Rotate the WiFi password and rewrite/accept history. Also never bake credentials into `public/firmware/*.ino` templates.

5. **`time_unknown` flaps to `online`.** `DeviceService.check_device_health` marks any `status != "online"` device with a fresh `last_seen` as online and emits `device_online` (and an FCM "back online" alert, rate-limited). Next heartbeat sets `time_unknown` again. Needs `check_device_health` to preserve `time_unknown` (treat it as "present").

16. **Frontend calls API pieces the tracked backend does not have.** `tankctl-web` uses `GET /relay-presets` and a `relay_type` field on relay create, but neither exists in tracked `src/` (only stale `__pycache__` for a `relay_presets` module is present locally). Register Tank relay rows and preset GPIO hints will fail or be ignored against a backend built from this repo. Commit the backend half or drop the UI usage.



6. **`delete_device` leaves orphans**: relay config rows (ORM has no FK), water schedules, push tokens, warning acks, and the device's Mosquitto `passwd`/ACL entry (so a re-registered same-name device appends a second ACL stanza and the old password hash is replaced but ACL grows). Telemetry and commands are deleted.
7. **Validation errors surface as HTTP 500.** `CommandService` raises `ValueError` (bad relay/value); `commands.py` catches `Exception` → `raise_500`. Clients can't distinguish bad input from a server fault. Map `ValueError` → 400/404.
8. **Commands that never execute stay `sent` forever.** `timeout` status exists but nothing sets it; `mark_command_failed` has no caller; `request_status` and `reboot_device` never reach `executed`. The UI's `useCommandAck` can only time out.
9. **`request_status` unsupported by ESP32 firmware** (logs "Unknown command"). Either implement or remove the route.
10. **Command-version trap.** Device ignores `version <= lastCommandVersion`; backend derives next version from DB history. If the commands table is emptied/device DB reset while a device keeps its in-RAM counter (or the reverse), commands are silently dropped until versions catch up. The device keeps the counter only in RAM (resets on reboot), so after reboot older-numbered commands are accepted again.
11. **Backend never sends `set_schedule`.** On-device schedule comes only from the device's HTTP pull at boot. A schedule edited in the UI while the device stays up is enforced by backend cron → desired state → commands, while Layer 2 on the device runs its old cached schedule until reboot. The two may disagree.
12. **Telemetry table is not a hypertable** in committed SQL (no `create_hypertable`, no retention), contrary to README/agents.md. Long-term growth is unbounded; `humidity` was renamed `tds` (migration 014) and docs still say `humidity`/`metric_name`.
13. **Migrations are untracked and incomplete** (`001, 010, 012, 013, 014` only; `010` has a bad FK reference `devices(id)`). Column additions to existing tables require remembering to run SQL by hand.
14. **LWT documented, not implemented** (`docs/LWT_IMPLEMENTATION.md`). Offline detection latency = `DEVICE_OFFLINE_TIMEOUT` (60 s) + sweep interval (30 s).
15. **`set_relay_<name>` vs `set_relay` + `relay_name` format divergence** between backend validator and firmware; only `set_<name>` is produced by the reconciler and is handled by firmware's fallback branch.

## Low / hygiene

16. `SCHEDULER_ENABLED` is configured but never read.
17. `ReportedStateHandler` fetches the last 20 commands per message and matches by `set_<relay>` + value; commands for a relay whose value was later overridden may be marked executed by a coincidental match.
18. Alert cooldown map is in-memory (resets on restart; breaks if run with multiple workers).
19. `Settings` default `fcm_service_account_json` is a hard-coded real-looking filename; ensure it is gitignored (`*firebase-adminsdk*.json` is).
20. `public/firmware/*.ino` in the web app are copies of `firmware/*.ino`; no sync step.
21. `FirmwareRelease/Deployment` tables are unused scaffolding; OTA is not wired (no routes, services, or firmware handler for `firmware_update`).
22. Telemetry uses temperature `0.0` as "no sensor" (`TelemetryService._normalize_metric`); a genuine 0 °C reading can't be stored. Acceptable for aquaria, worth knowing.
23. Domain `Device.is_online` uses naive `datetime.utcnow()` (deprecated in 3.12+); DB columns are naive UTC.
24. `PUT /devices/{id}/shadow` accepts arbitrary string values for relay keys; only the command validator (at send time) rejects unknown relays, so a bad desired key causes a reconcile error loop every 10 s (logged, other relays unaffected).

## Documentation drift

| Doc | Drift |
|-----|-------|
| `README.md`, `agents.md` | Old schema (`metric_name/metric_value`, `devices.device_secret` shape), missing routes/tables, `models.py` (now a package), says `main.py` twice. They carry a "see migrations/ & routes/" note |
| `agents.md`, `.github/agents/*` | Describe a Next.js `tankctl-web`; real app is Vite/React Router. Copilot chat-mode files, not Claude subagents |
| `CLAUDE.md` | Says `tankctl-web` does not exist — it does now (PR #16). Mentions duplicate migration numbers already resolved and 013 rename; only 5 migrations remain |
| `docs/LWT_IMPLEMENTATION.md` | Describes feature not in code |
| `docs/backend/guides/*COMPLETE*.md` | Point-in-time status reports |
| `firmware/esp32/MQTT_PROTOCOL_v2.0.md` | Accurate for the device side; backend doesn't produce its `config` shape |

## Suggested next steps (not done)

1. Verify #1 with `tools/device_simulator.py` or mosquitto_sub + a real ESP32; fix payload; add a test asserting the pushed JSON parses under the firmware's expected schema.
2. Add simple auth (shared bearer token via env) to REST + WS; exempt `/health` and the two device endpoints behind a device secret.
3. Make `check_device_health` respect `time_unknown`.
4. Map service `ValueError` → 4xx; add command timeout sweeper to move stale `sent` → `timeout` and emit `command_failed`.
5. Decide OTA: wire it up or drop the tables.
6. Add `create_hypertable` + retention to a new numbered migration and a minimal migration runner.
