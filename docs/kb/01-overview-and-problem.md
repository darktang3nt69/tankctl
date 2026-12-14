# 01 — Overview and Problem Statement

## The problem

Hobbyist/prosumer aquarium and water-tank owners need to:

1. **Automate** relays: lights on a daily schedule, a filter/pump kept running, optionally a heater or CO2.
2. **Monitor**: water temperature, TDS (total dissolved solids), device health.
3. **Be told** when something is wrong (device offline, temperature out of range) and when chores are due (water changes).
4. **Not kill the fish when the network, the backend or the clock fails.**

Commercial options are cloud-locked. TankCtl is **self-hosted**: one Docker Compose stack on a home server/NAS, cheap ESP32 hardware, no vendor cloud (FCM is the only external dependency, and only for push).

## Design stance

- **Backend owns intent, device owns execution.** The backend says what state it wants (`desired`); the device does the physical thing and reports what it has (`reported`). Neither assumes the other is reachable.
- **Eventual consistency, not RPC.** Commands are fire-and-forget over MQTT QoS 1; correctness comes from the shadow reconciler re-sending until `reported` matches `desired`.
- **Idempotency by version.** Every command carries a strictly increasing integer `version`; a device ignores anything `<=` the last it processed.
- **Fail safe, locally.** The newest subsystem ([06](06-fail-safe-relay-stack.md)) moves the safety-critical decisions (schedule, max-on cutoff, fallback state) onto the device itself.

## What is in the repo

| Path | What | State |
|------|------|-------|
| `src/` | FastAPI + MQTT + APScheduler backend (Python, SQLAlchemy 2, paho-mqtt 1.x) | Working, ~9.9k LOC |
| `firmware/esp32/tankctl_esp32.ino` | ESP32 firmware v2.0.0 multi-relay, RTC, fail-safe layers (~2000 lines) | Current target. RTC/DS3231 layers written but **not yet verified on hardware** |
| `firmware/Arduino Uno EK R4 Wifi/tankctl_device.ino` | Older single-light Arduino UNO R4 firmware (~1170 lines) | Legacy; no multi-relay/fail-safe |
| `tankctl-web/` | React 19 + Vite + Tailwind 4 + shadcn/Radix dashboard | Built (shadcn migration merged in PR #16) |
| `migrations/` | 5 hand-run `.sql` files | Mostly documentation; see [04](04-data-model.md) |
| `tools/` | Device simulator, MQTT ACL verifier, WS monitor, firmware build/upload scripts, FCM cred validator | Dev tooling |
| `grafana/` | Provisioned Grafana + TimescaleDB datasource + telemetry dashboard | Optional |
| `docs/` | Older guides + `superpowers/` specs/plans + this KB | Mixed freshness |
| `tests/` | 9 pytest/unittest files | Not run by author of KB |

## Domain vocabulary (short)

- **Device / tank**: one controller board, identified by `device_id` (also its MQTT username).
- **Relay**: a named switched output on a device (`light`, `pump`, `heater`, ...) with a GPIO pin and fail-safe contract.
- **Shadow**: JSON `{desired, reported, version}` per device.
- **Command**: `set_<relay>` / `reboot_device` / `set_schedule` ... with `version`.
- **Telemetry**: `temperature`, `tds`, `pressure` samples (TimescaleDB).
- **Event**: internal domain event (`device_offline`, `command_sent`, ...) persisted and pushed to UIs.
- **time_unknown**: device status meaning "my clock can't be trusted; I'm holding relays at their fail-safe default".

Full glossary: bottom of [05](05-mqtt-and-device-protocol.md).

## Maturity snapshot

- Backend core (shadow, commands, telemetry, events, scheduler, alerts, push): implemented.
- Multi-relay + relay config + fail-safe contract: implemented backend-side; ESP32 side implemented, hardware-unverified.
- Per-device MQTT credentials + ACL: implemented (backend writes `passwd`/`acl`, SIGHUPs Mosquitto via Docker socket).
- Web UI: implemented (Overview, Tank detail with Light/Water/Relays/Commands tabs, Alerts, Settings).
- **No API authentication** at all. See [10](10-known-issues-and-gaps.md).
- Firmware OTA: DB tables and a command `metadata` hook exist; **no routes/service drive it**.
