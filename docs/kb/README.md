# TankCtl Knowledge Base

Code-derived reference for the TankCtl repo. Written from a read of `src/`, `firmware/`, `migrations/`, `tankctl-web/`, `docker-compose.yml` and the existing docs. Where code and older docs disagree, **code wins** and the disagreement is logged in [10-known-issues-and-gaps.md](10-known-issues-and-gaps.md).

Snapshot: 2026-12-14, branch `main` @ `0d03c8d`. Tests were **not executed** while writing this (no Python on the authoring machine's PATH).

## Reading order

| # | File | Answers |
|---|------|---------|
| 01 | [01-overview-and-problem.md](01-overview-and-problem.md) | What problem, who for, what is in the repo, maturity |
| 02 | [02-architecture.md](02-architecture.md) | Layers, runtime components, startup, key flows (diagrams) |
| 03 | [03-backend-modules.md](03-backend-modules.md) | Every backend module and what it owns |
| 04 | [04-data-model.md](04-data-model.md) | Postgres + TimescaleDB schema, where it really comes from |
| 05 | [05-mqtt-and-device-protocol.md](05-mqtt-and-device-protocol.md) | Topics, payloads, command versioning, shadow semantics |
| 06 | [06-fail-safe-relay-stack.md](06-fail-safe-relay-stack.md) | Per-relay contract, RTC/schedule/watchdog/time_unknown, MQTT ACL |
| 07 | [07-api-reference.md](07-api-reference.md) | REST + WebSocket endpoints |
| 08 | [08-web-frontend.md](08-web-frontend.md) | `tankctl-web` React app |
| 09 | [09-deployment-and-ops.md](09-deployment-and-ops.md) | Docker stack, env vars, migrations, tools, tests |
| 10 | [10-known-issues-and-gaps.md](10-known-issues-and-gaps.md) | Bugs, mismatches, security gaps, stale docs |

## One-paragraph summary

TankCtl is a self-hosted controller for aquarium/water-tank hardware. ESP32 (or Arduino UNO R4 WiFi) devices drive relays (light, pump, heater, ...) and read sensors (DS18B20 temperature, TDS). They talk **only** to a Mosquitto broker. A FastAPI backend keeps a per-device **shadow** (`desired` vs `reported`), sends versioned idempotent commands to close the gap, stores telemetry in TimescaleDB, fires push alerts via FCM, and streams live events to a React dashboard over WebSocket. The newest work makes the relays **fail-safe**: the device enforces its own schedule, a hard on-time ceiling and a safe state when it can't trust its clock, so the network/backend is never needed to do the safe thing.

## Other docs in `docs/` (pre-existing, not part of this KB)

`docs/backend/**` (API, telemetry, docker, light scheduling guides), `docs/device_firmware/**`, `docs/devices/`, `docs/ui/` (UI spec/tasks), `docs/testing/`, `docs/superpowers/{specs,plans}/` (design specs for fail-safe stack, shadcn migration, visual redesign). Several are historical "IMPLEMENTATION_COMPLETE" status notes; treat as history, not reference.
