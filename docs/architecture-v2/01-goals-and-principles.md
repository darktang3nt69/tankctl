# 01 — Goals, Principles, System Context

## 1. Problem restated

Hobbyist/prosumer aquarium keepers need to: (1) automate relays — lights on a schedule, a filter/pump that stays on, optionally CO2 and a heater; (2) monitor water temperature and TDS and device health; (3) be notified of problems and chores (water changes); (4) never harm livestock when the network, the server, the clock or the firmware misbehaves. It must be self-hosted on a home server, run on cheap hardware, and be operable by one person.

## 2. Goals

| # | Goal | Measurable target |
|---|------|-------------------|
| G1 | Safe by construction | No single software or network failure leaves a relay in a harmful state longer than its configured ceiling; fail-safe state reached ≤ 2 s after detecting an untrusted clock/config |
| G2 | Autonomous devices | With hub, router and internet down, a tank follows its schedule for ≥ 30 days using only RTC + flash config |
| G3 | Always locally controllable | Any relay can be toggled from a phone on the LAN without the hub (`http://tankctl-<id>.local`) |
| G4 | One source of truth per concern | Schedule = device; intended config = hub; history = hub. No concern is authoritative in two places |
| G5 | Feature parity with v1 | Every v1 user-visible feature available (see [10](10-migration-and-roadmap.md) parity matrix) |
| G6 | Simple to operate | One hub container, optional Grafana. No broker, no second DB, no Docker socket |
| G7 | Testable safety | All safety logic covered by native unit tests; CI-run simulator exercises the same core |
| G8 | Upgradable | Signed OTA with automatic rollback, staged fleet rollout |
| G9 | Honest status | UI distinguishes *pending* (config rev not yet applied), *confirmed*, *offline*, *time-untrusted*, *cutoff-latched* |

## 3. Non-goals (v1 of v2)

- Multi-user accounts/roles, multi-tenant SaaS, internet-exposed deployment without a VPN/reverse proxy.
- TLS on the device (documented hardening path only).
- Boards other than ESP32 (UNO R4 dropped).
- Closed-loop control beyond a *reserved schema slot* for thermostat control (heater) — see 03 §14 roadmap.
- Cloud sync, vendor cloud, mobile native app (web + ntfy covers it).
- Secure boot / flash encryption (documented as hardening; not required for LAN scope).
- Replacing Grafana (hub exposes `/metrics`; Grafana optional).

## 4. Constraints

- Hardware: ESP32-WROOM-32 (4 MB flash, 520 KB SRAM, dual core 240 MHz), DS3231 RTC, DS18B20, analog TDS probe, 2–8 channel relay board.
- Network: 2.4 GHz WiFi on home LAN; mDNS available; no guaranteed internet.
- Scale: 1–20 tanks, 1 user. Design for 20, test at 50.
- Ops: one Docker host; `docker compose up` must be the install story.
- Team: one developer; prefer boring, minimal moving parts.
- Time zone aware schedules (default Asia/Kolkata in v1; device `tz` configurable).

## 5. Principles

1. **Backend owns intent; device owns execution.** The hub *declares* configuration; the device *validates and enforces* it. The device never needs permission to be safe.
2. **Safety is local, independent, and tested.** Safety checks (ceiling, fail-safe, time trust) live in separate code paths and tasks from scheduling and networking; each is unit-tested on a PC.
3. **Idempotent, revisioned writes instead of commands.** `PUT /config {rev}`: higher rev wins, same rev + same content is a no-op. No queues, no ordering hazards, no replay danger.
4. **Overrides expire.** Anything a human does manually has a TTL unless they explicitly "hold", and even a hold is bounded by the ceiling.
5. **Fail toward the safe physical state.** Wiring (NC/NO) is part of the contract so a dead MCU defaults the load to its safe state without software.
6. **One schema, generated.** The JSON Schema is the contract; code is generated from it.
7. **Pull state, push changes.** The hub resyncs full state on every (re)connect (idempotent), then streams deltas. No assumption about missed messages.
8. **Boring tech.** SQLite, FastAPI, ArduinoJson, esp_http_server. No broker, no ORM magic beyond what's needed, no event bus.
9. **Make unsafe states visible.** The UI never shows "on" for a pending request; it shows what the device reports.
10. **Small blast radius per component.** A hub bug must not be able to damage livestock; the device clamps config to compiled hard limits.

## 6. System context

```
                        ┌──────────────────────────────── LAN / VPN ───────────────────────────────┐
                        │                                                                         │
 Phone / Laptop  ──HTTPS(reverse proxy)/HTTP──▶  HUB (1 container)                                  │
 (browser)                                       ├─ REST + WS API   ◀──────────── SPA (React)      │
                                                 ├─ Connection manager (1 task / tank)             │
                                                 ├─ SQLite (WAL): registry, config revs,           │
                                                 │   history, events, audit, water log, alerts     │
                                                 ├─ Alert engine ──▶ ntfy / webhook                │
                                                 ├─ Fleet OTA (image store, rollouts)              │
                                                 └─ optional bridges: Prometheus /metrics, MQTT/HA │
                                                              │ HTTP + WS (Bearer token)           │
                       ┌──────────────────────────────────────┼───────────────────────┐            │
                       ▼                                      ▼                       ▼            │
                 ESP32 tank #1                          ESP32 tank #2           ESP32 tank #N      │
                 core + shell                           …                        …                 │
                 /api/v1, /ws, /metrics, mini-UI                                                   │
                 DS3231, DS18B20, TDS, relays                                                      │
                        └─────────────────────────────────────────────────────────────────────────┘
 Direct path (hub down): phone ──HTTP──▶ http://tankctl-tank1.local (mini-UI, override, state)
 Notifications: hub ──HTTPS──▶ ntfy.sh or self-hosted ntfy (optional internet)
```

Trust boundaries: (a) browser ↔ hub (authenticated session); (b) hub ↔ device (bearer token, plaintext LAN); (c) device ↔ hardware (compiled hard limits); (d) hub ↔ internet (outbound ntfy only).

## 7. Failure domains and expected behavior

| Failure | Device behavior | Hub behavior | User sees |
|---------|-----------------|--------------|-----------|
| Hub down | Runs schedule; serves local API/UI; keeps 24 h ring | n/a | Tanks fine; local UI works; history gap later backfilled (≤ 24 h at 1-min resolution) |
| WiFi/router down | Same | Tanks → offline; alert after `for_s` | Offline banner; device continues autonomously |
| Device reboot/power loss | Boots to fail-safe within ≤ 1 s of GPIO init, loads config, resumes schedule from RTC | Detects new `boot_id`, resyncs, backfills | `boot` event; no config loss |
| RTC dead battery / missing | `time_unknown`: schedules suspended, relays at `fail_safe`; NTP can restore | Alert `time_untrusted` | Banner on tank; overrides still work |
| Config corrupted | Falls back to other slot, else to compiled-minimal safe config (all known pins at fail-safe) | Drift detected → re-push | Alert `config_invalid` |
| Firmware bad after OTA | Self-test fails → automatic rollback to prior partition | Rollout paused, tank marked failed | OTA failure event |
| Scheduler/logic bug | Independent ceiling task still cuts relay at its ceiling | n/a | `cutoff_tripped` event + alert |
| Heap exhaustion from network load | Net task sheds WS clients; control unaffected; TWDT reboots only if control starves | Reconnect | `heap_low` warning |
| Hub DB corruption | n/a | Restore from daily backup; devices unaffected; intended configs re-adopted from devices | Admin recovery doc (08) |
| Hub compromise | Device clamps config to hard limits; signed OTA only | Attacker can change configs and overrides, re-arm trips, and redeclare a pin's kind to escape its limit | Mitigation: network isolation, tokens |
| Water sensor failure | `valid=false`, `sensor_invalid` event; heater (future) fails to off | Alert | Stat tile shows "—" |

## 8. Scale and performance targets

| Dimension | Target |
|-----------|--------|
| Tanks per hub | 20 (load-tested with 500 simulated) |
| Device telemetry | 1 sample / 10 s live (WS), 1 / min in ring and hub DB |
| Hub WS → browser fan-out | ≤ 20 browsers |
| End-to-end override latency (browser → relay → UI confirm) | p95 < 500 ms on LAN |
| Config apply latency | p95 < 300 ms (validate + flash write) |
| Time to detect device offline | ≤ 45 s (WS ping 15 s × 3) |
| Hub steady-state resource | < 150 MB RAM, < 5 % of one core with 20 tanks |
| History retention | raw 7 d, 5-min 1 y, hourly forever (≈ 15 MB/tank/year) |
| Device heap floor | ≥ 60 KB free under load |
| Control-loop jitter | 1 s tick within ±50 ms p99 while serving 3 WS + 6 HTTP clients |

## 9. Technology choices (with rejected alternatives)

| Concern | Choice | Rejected | Why |
|---------|--------|----------|-----|
| Device framework | PlatformIO + Arduino-ESP32 (IDF underneath), IDF components for http_server, mDNS, OTA, TWDT | Pure ESP-IDF; ESPHome | Existing Arduino code reusable; IDF APIs available when needed. ESPHome rejected because the bespoke fail-safe core and API contract matter more than YAML convenience |
| Device HTTP | `esp_http_server` (+ WS support) | ESPAsyncWebServer | Fewer deps, predictable memory. **Spike S1** verifies WS support in the pinned core; fallback is the maintained ESPAsyncWebServer fork behind the same interface |
| Device JSON | ArduinoJson 7 with fixed-capacity docs | cJSON | Already used; bounded memory |
| Device persistence | NVS (A/B slots + CRC) | SPIFFS/LittleFS for config | NVS wear leveling + atomic key writes; LittleFS reserved for static UI assets |
| Time | DS3231 (UTC) + SNTP | NTP only | Must survive no-network boot |
| Transport hub↔device | HTTP + WebSocket | MQTT, gRPC, CoAP | Debuggable with curl; no broker; browsers can talk to it too; transport hidden behind an interface so MQTT/other is swappable |
| Hub language | Python 3.12 / FastAPI | Go, Node | Existing team code/skills; I/O-bound workload; asyncio sufficient for 20 tasks |
| Hub DB | SQLite WAL | Postgres + Timescale | One file, trivial backup; telemetry volume is tiny |
| Hub UI | Existing React 19/Vite/Tailwind/shadcn SPA, served as static files | New framework | ~60 % reuse |
| Notifications | ntfy (HTTP POST) + webhook | FCM, SMTP | No Google dependency; works from a phone with ntfy app |
| Schema/codegen | JSON Schema 2020-12 → pydantic v2 (datamodel-code-generator), TS (json-schema-to-typescript), C++ validators (generated tables + ArduinoJson checks) | Protobuf | Human-readable, curl-friendly |
| Auth | Static bearer token (device); argon2id + signed cookie session (hub) | OAuth/OIDC | Single-user LAN scope; reverse proxy can add SSO |
