# TankCtl v2 Architecture

Status: **proposed** (design spec, nothing implemented). Authored 2026-12-14 against repo state `main` @ `ce49cd0`.
Supersedes, if adopted: the MQTT + shadow + reconciler architecture documented in [`docs/kb/`](../kb/README.md).

TankCtl v2 is a rebuild of the *control architecture* for the same problem (see [`docs/kb/01-overview-and-problem.md`](../kb/01-overview-and-problem.md)), keeping every user-visible feature of v1 (parity matrix in [10](10-migration-and-roadmap.md)). It supports **ESP32 only**.

## One-paragraph summary

Each ESP32 tank controller is **autonomous and self-describing**: it owns its schedule, setpoints, safety limits and relay state machine, persists them in flash, keeps time with a battery-backed DS3231, serves a small authenticated HTTP/WebSocket API plus a minimal web page of its own, and enforces safety (hard on-time ceilings, fail-safe states, untrusted-clock handling) in a pure, natively unit-tested C++ core that is isolated from networking on a separate core and task. A single **hub** process (FastAPI + SQLite + the React UI) is the *control plane and memory*: it keeps a device registry, holds one WebSocket per device, stores history with backfill from device ring buffers, evaluates alerts, manages configuration revisions and drift, runs fleet OTA rollouts, and hosts the water-change log and reminders. The hub is **never in the safety path**: if it, the network, or the broker (there is none) disappears, the tanks keep doing the right thing and remain controllable at `http://tankctl-<id>.local`.

## Document map

| # | File | Contents |
|---|------|----------|
| 00 | this file | Summary, decision log, glossary |
| 01 | [01-goals-and-principles.md](01-goals-and-principles.md) | Goals, non-goals, constraints, principles, system context, failure domains, scale targets |
| 02 | [02-device-hardware.md](02-device-hardware.md) | BOM, wiring, pin map, relay wiring (NO/NC), RTC, sensors, power, hardware safety backstops, partition table |
| 03 | [03-device-firmware.md](03-device-firmware.md) | Layering, core library, tasks/cores, arbitration order, state machines, time, schedules, overrides, ceilings, persistence, boot, watchdogs, sensors, history/event rings, resource budgets |
| 04 | [04-device-api.md](04-device-api.md) | REST + WS contract, auth, errors, provisioning/enrollment, OTA, mDNS, metrics, limits |
| 05 | [05-contract-schemas.md](05-contract-schemas.md) | Config/state/event/sample schemas, validation rules, versioning, codegen |
| 06 | [06-hub.md](06-hub.md) | Hub modules, connection manager and sync protocol, SQLite schema, rollups, alerts, notifications, config/drift, water log, fleet OTA, hub API |
| 07 | [07-ui.md](07-ui.md) | Hub SPA, device mini-UI, page-by-page, live data, UX rules for safety |
| 08 | [08-security-deployment-observability.md](08-security-deployment-observability.md) | Threat model, secrets, network, deployment, backup, upgrades, logging/metrics |
| 09 | [09-testing-and-verification.md](09-testing-and-verification.md) | Test pyramid, native core tests, simulator, contract tests, HIL, soak/load/chaos, acceptance criteria |
| 10 | [10-migration-and-roadmap.md](10-migration-and-roadmap.md) | v1→v2 mapping, parity matrix, data migration, phases/estimates, risks, open questions |
| 11 | [11-kubernetes.md](11-kubernetes.md) | k8s manifests, single-replica constraint, device reachability, ingress/WS, NetworkPolicy, backup, tunnel topologies |

## Decision log (summary)

Full rationale lives in the section noted. IDs are stable; reference them in code review.

| ID | Decision | Section |
|----|----------|---------|
| D1 | ESP32 (WROOM-32) is the only supported board | 01 |
| D2 | No MQTT broker in the control path; devices expose HTTP/WS; hub is a client | 01, 04 |
| D3 | Device is the single source of truth for runtime state; hub holds *intended* config with revisions and reconciles by `PUT /config` | 03, 06 |
| D4 | No command queue / shadow / command versions. Config (revisioned, idempotent) + overrides (TTL) + a few one-shot actions | 03, 04 |
| D5 | Safety logic in a pure C++ core, host-testable, no Arduino/IDF includes | 03 |
| D6 | Control and cutoff tasks isolated from networking (separate core, higher priority, TWDT-supervised) | 03 |
| D7 | Relay wiring is explicit (`contact` NO/NC + `coil_active`) so "fail-safe state" maps to a physical state even with the MCU dead | 02, 05 |
| D8 | Manual overrides always have a TTL and live in RAM only; reboot clears them | 03 |
| D9 | Cutoff trips *latch* the relay off until explicit re-arm or next schedule on-edge | 03 |
| D10 | In `time_unknown` schedules are suspended and relays hold `fail_safe`; explicit overrides are still honored (TTL uses monotonic time) and still bounded by ceilings | 03 |
| D11 | RTC stores UTC; local time derived with POSIX TZ string; schedules are local wall-clock | 03 |
| D12 | Hub: Python 3.12 + FastAPI + SQLite (WAL); one process, one container | 06 |
| D13 | Telemetry history owned by hub (raw → 5-min → hourly rollups); device keeps 24 h / 1-min RAM ring for backfill | 06 |
| D14 | Alerts evaluated in hub; delivered via ntfy (default) / webhook; no Firebase | 06 |
| D15 | Water-change schedules, test log, reminders live in hub (no device involvement) | 06 |
| D16 | Single JSON Schema contract generates device validators, hub models, TS types | 05 |
| D17 | OTA images are ECDSA P-256 signed; device verifies before boot-partition switch; app rollback enabled; hub stages rollouts | 04, 06 |
| D18 | Provisioning by SoftAP captive portal + one-time enrollment code; no credentials baked into firmware | 04 |
| D19 | Auth: per-device bearer token (device), single admin login (hub); no TLS on device in v1, LAN/VPN-only exposure | 08 |
| D20 | Optional MQTT/Home Assistant bridge in hub, off the control path | 06 |
| D21 | Hub is the only thing browsers talk to normally; device connection budget stays at ≤4 clients | 03, 04 |
| D22 | v1 stays running during migration; cut over tank by tank | 10 |
| D23 | Deploy target is Kubernetes: hub as 1-replica StatefulSet on block PVC; static device addresses (no mDNS in pods); LB for device-facing enroll/OTA | 11 |

## Glossary

| Term | Meaning |
|------|---------|
| Tank / device | One ESP32 controller and the aquarium it runs |
| Relay | A logical switched output with name, kind, schedule, fail-safe contract. Logical state is `on`/`off` (load energised / not) |
| Coil / contact | Physical relay coil (driven by GPIO) and contact (NO/NC) that switches the load |
| Config | Revisioned JSON document describing relays, schedules, sensors, tz, limits. Persisted on device |
| Rev | Monotonic integer on config; higher wins |
| Intended config | Hub's stored copy of what a tank *should* run |
| Override | Temporary manual state with TTL |
| Hold (manual mode) | Config-level `mode: manual` that suspends the schedule indefinitely (still ceiling-bounded) |
| Ceiling | Max continuous-on seconds for a relay; enforced independently of schedule |
| Latch | State after a ceiling trip: relay forced off until re-armed |
| Fail-safe | Per-relay state (`on`/`off`) forced when time or config cannot be trusted or at boot before config loads |
| `time_unknown` | Condition where the device cannot trust its clock |
| Boot id | Random value per boot; lets the hub detect restarts and resume rings |
| Core | The pure C++ library with all safety/schedule logic |
| Shell | Device code that wires core to hardware, flash, and network |
| Hub | The central server process |
| Sample | One timestamped set of sensor readings |
| Drift | Device `config_rev`/hash differs from hub's intended config |
