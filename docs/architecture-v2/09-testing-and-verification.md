# 09 — Testing and Verification

Principle: safety claims are only as good as the tests that can fail them. Each safety rule in 03 has a named test below.

## 1. Pyramid

| Layer | Where it runs | Scope | Speed |
|-------|---------------|-------|-------|
| Core unit tests (Unity/GoogleTest) | PC (`pio test -e native`) | Arbitration, schedule math, ceilings, time trust, overrides, validation | ms |
| Golden-sequence tests | PC | Recorded input traces → expected relay/event traces | ms |
| Property/fuzz tests | PC (libFuzzer/AFL++ on config parser + core tick) | No crash, invariants hold, no allocation | minutes |
| Contract tests | CI | Same fixtures through pydantic, C++ validator, simulator `PUT /config` | seconds |
| Hub unit tests | pytest | Alert state machine, rollups, sync logic, config drift, water schedule expansion | seconds |
| Hub integration | pytest + simulator | Hub ↔ N simulated devices over real HTTP/WS | tens of s |
| SPA tests | vitest + Playwright (against hub + simulator) | Critical flows | minutes |
| Firmware build/size | CI | Compiles, size gate, static analysis | minutes |
| HIL (hardware-in-loop) | Bench rig | Real ESP32 + relays + RTC | manual/nightly |
| Soak/chaos | Bench + simulator | 72 h stability, network faults | days |

## 2. Native simulator

`libtankctl_core` (C ABI) + a Python `SimDevice` that implements the device REST/WS API in-process (FastAPI app) using the **real** core for all decisions, with a controllable virtual clock, virtual sensors, and fault injection:
- clock: advance/jump, RTC lost power, DST transitions
- sensors: stuck, out of range, noisy, intermittent
- network: drop, delay, partition, reorder (WS), slow responses, 503 `overloaded`
- device: reboot (new boot_id, ring reset), config corruption, flash write failure
Used by: hub integration tests, SPA e2e, demo mode (`docker compose --profile demo`), and developers without hardware. Replaces v1's separate simulator that diverged from firmware.

## 3. Core test catalogue (must exist before firmware ships)

### Arbitration (03 §3)
- A1 each priority level wins over all lower levels (table-driven, 7×7).
- A2 override beats schedule; expires exactly at TTL (monotonic) even if RTC jumps.
- A3 `time_unknown` + scheduled relay → fail_safe; + override → override honored.
- A4 manual hold survives reboot (config) but override does not.
- A5 cutoff latch overrides everything, including a new schedule edge only releasing on next *on* edge.

### Schedule (03 §5)
- S1 same-day, overnight, multiple windows, overlapping windows, all-days/some-days masks.
- S2 overnight window day-bit semantics (Mon 22:00–06:00 active Tue 03:00 with Mon bit).
- S3 DST spring-forward / fall-back for tz `CET-1CEST,M3.5.0,M10.5.0/3` and `IST-5:30` (no DST).
- S4 boot mid-window turns on immediately; boot at edge second.
- S5 `on == off` rejected; 1-minute windows; 23:59→00:00.

### Ceiling (03 §8)
- C1 continuous on ≥ ceiling → latch + off + event (core and independent cutoff implementation separately).
- C2 off ≥ 5 s resets counter; off < 5 s does not.
- C3 hard limit overrides larger/null config for light/co2/heater.
- C4 override on beyond ceiling latches; re-arm path resets; override with `rearm` flag.
- C5 core vs task disagreement emits `cutoff_disagreement` and the safer (off) wins.
- C6 reboot counter behavior documented/tested; `boot_loop` data present.

### Time trust (03 §4)
- T1 lostPower/OSF → untrusted; SNTP success → trusted, RTC rewritten.
- T2 RTC vs SNTP delta > 5 s corrected, > 10 min warning.
- T3 year < 2025 / earlier than build time → untrusted.
- T4 untrusted → trusted transition recomputes relay state from clock immediately.

### Config (03 §9–10, 05)
- V1 every invalid fixture rejected with the expected pointers; every valid accepted.
- V2 rev ordering: higher wins, same-hash idempotent, same-rev different hash 409.
- V3 A/B persistence: power-cut simulated at each step of apply → boot yields old-or-new, never invalid; both corrupt → minimal safe mode with pins at fail-safe.
- V4 payload at size limits; fuzz parser for crashes/UB under sanitizers (ASan/UBSan).
- V5 canonical hash identical across C++/Python/TS for fixtures.

### Sensors
- N1 invalid reads debounced (3 bad → `sensor_invalid`, 2 good → `sensor_ok`).
- N2 TDS invalid when reference temp invalid.

## 4. Hub tests

| Area | Cases |
|------|-------|
| Sync | reconnect after reboot (new boot_id) backfills history without duplicates; reconnect without reboot; events dedupe on `(boot_id, seq)`; clock suspect device timestamps |
| Drift | each row of 06 §6.2 table; Adopt and Overwrite flows; push 422 rolls intent back |
| Alerts | state machine with injected time: pending→firing→resolved, cooldown re-notify, flapping suppression, per-tank thresholds, dismissal/ack semantics, notification rate limit |
| Rollups | boundary buckets, idempotent re-run, purge only after rollup exists, DST irrelevant (UTC) |
| Water | weekly/custom/interval expansion across DST, reminder idempotency across restart, catch-up window, completion semantics |
| Fleet | rollout state machine: canary fail pauses; wave ordering; skip heater-active; resume/abort; device rollback detection |
| Security | login rate limit, CSRF, token encryption round trip, enrollment code single-use/expiry, audit entries for each mutation |
| DB | migrations from empty and from each prior version; backup/restore round trip |

Hub coverage target: ≥ 85 % lines in `services/`, `alerts/`, `devices/sync.py`, `fleet/`; mutation testing (mutmut) on `alerts/` and `services/config`.

## 5. Integration and e2e scenarios (simulator-backed)

1. Fresh install: enroll → default config → light schedule runs → override → cancel.
2. Hub down 2 h and returns: history backfilled at 1-min resolution; no duplicate events.
3. Device reboot: boot event, resync, drift none; relay states continuous.
4. Config edit while offline: queued/pending, applied on reconnect.
5. Device-side change (curl) → drift `device_ahead` → Adopt.
6. Temperature out of range → alert fires after `for_s`, recovers, notification content correct (mock ntfy).
7. Cutoff trip → latched banner → re-arm.
8. OTA rollout: canary success → wave; injected failure → rollback and pause.
9. 20 simulated tanks at 10 s samples for 1 h: hub CPU/RAM within targets, no sample loss.

## 6. Hardware-in-loop checklist

| ID | Test | Pass criterion |
|----|------|----------------|
| HIL-1 | Power-on pin state | Oscilloscope/logic analyser: each relay pin at fail-safe level within 150 ms of reset; no glitch to active level on any pin (incl. unknown pins) |
| HIL-2 | Pull the plug | Each load reaches its fail-safe state; restore → resumes schedule |
| HIL-3 | RTC battery removal | After power cycle device reports `time_trusted=false`, relays at fail-safe; SNTP restores |
| HIL-4 | Hung control task | Inject infinite loop in control task: TWDT reboots ≤ 6 s; cutoff task still enforces during hang |
| HIL-5 | WiFi flapping (AP off/on 100×) | No crash, heap stable, schedule unaffected |
| HIL-6 | Brownout | Supply sag to 4.3 V: clean reset, no relay stuck |
| HIL-7 | OTA bad image (bit flip, wrong sig, power cut mid-flash) | Rejected or rolled back; device remains functional |
| HIL-8 | Sensor unplugged | `valid=false`, events, no control disruption |
| HIL-9 | Strapping pins | Boot succeeds with relay board attached on all default pins (esp. no pin 12/0/2/15 on relay inputs) |
| HIL-10 | Relay endurance | 10 000 toggles at min interval, no missed toggles, contact check |

## 7. Load and soak

- **S1 spike (before committing to the architecture)**: ESP32 with real core + esp_http_server + WS; 3 WS clients + 6 HTTP clients hammering `/state` at 5 Hz plus 1 hub client with `/history` backfills for 72 h. Pass: heap floor ≥ 60 KB, zero WDT resets, control jitter p99 ≤ ±50 ms (measured via GPIO toggle on logic analyser), no memory growth > 2 KB/24 h. If fail → switch transport behind the interface (outbound WS/MQTT) without touching core.
- **Soak**: 7 days on 2 real tanks with fault injection (AP power cycles, hub restarts, config pushes every hour).
- **Chaos on hub**: kill -9 during writes; disk full; clock jump; DNS failure.
- **Perf**: `/state` p99 < 50 ms; `PUT /config` p99 < 300 ms; `/history` (500 samples) < 150 ms.

## 8. Acceptance criteria (go/no-go for replacing v1 on a tank)

1. All core tests green incl. fuzz 1 h clean under ASan/UBSan.
2. HIL-1…HIL-9 pass on two boards.
3. 72 h spike/soak passes thresholds.
4. Feature parity matrix (10 §2) all "done" or consciously deferred.
5. Backup/restore drill performed once.
6. Rollback plan (10 §6) rehearsed: flashing v1 firmware and re-pointing MQTT stack works.

## 9. CI layout

```
.github/workflows/
  contract.yml   # regenerate + diff, fixtures through all validators
  core.yml       # native tests, sanitizers, fuzz smoke 2 min, golden traces
  firmware.yml   # esp32 build, size gate, clang-tidy, sign (release only)
  hub.yml        # ruff, mypy, pytest (unit + integration with simulator), pip-audit
  web.yml        # tsc, eslint, vitest, playwright (headless) against sim
  nightly.yml    # 30 min soak with simulator, 20 tanks; long fuzz
```
(No CI exists in v1; these are proposed.)
