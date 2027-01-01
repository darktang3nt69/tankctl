# 03 — Device Firmware

## 1. Layering

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│ SHELL (Arduino-ESP32 + ESP-IDF)                                                   │
│  net: WiFi/mDNS/SNTP  http: esp_http_server + WS  ota  provisioning(SoftAP)       │
│  storage: NVS A/B   sensors: RMT 1-wire, ADC   rtc: DS3231 (I²C)   gpio   leds     │
│  rings: history(1 min×24 h)  events(64)                                           │
├────────────────────────────── HAL interface (C++ abstract) ───────────────────────┤
│ CORE (pure C++17, no Arduino/IDF headers, no heap after init, no globals)         │
│  config model + validation   schedule evaluator   arbitration   override manager  │
│  ceiling/latch watchdog      time-trust state machine   sensor validity           │
│  event generation            deterministic: tick(inputs) → outputs                │
└───────────────────────────────────────────────────────────────────────────────────┘
```

The core is compiled twice: for the ESP32 (inside the firmware) and for the host (native unit tests, the simulator, fuzzing). It exposes a C ABI (`libtankctl_core`) so the Python simulator can load it via cffi.

### Core interface (sketch)

```cpp
namespace tankctl {

struct TimeInput {            // from HAL each tick
  uint64_t mono_ms;           // monotonic, never goes backwards
  bool     rtc_valid;         // RTC trusted (not lostPower, OSF clear, year sane)
  int64_t  utc_s;             // valid iff rtc_valid
  int32_t  local_sod_s;       // seconds since local midnight, valid iff rtc_valid
  uint8_t  local_dow;         // 0=Mon..6=Sun, valid iff rtc_valid
};

struct SensorInput { bool valid; float value; };

struct CoreInputs {
  TimeInput  time;
  SensorInput sensors[kMaxSensors];
  bool        gpio_readback[kMaxRelays];   // actual pin state mapped to logical (for cutoff cross-check)
  bool        config_valid;                // false → minimal safe mode
};

struct RelayOutput { bool logical_on; Reason reason; };
struct CoreOutputs {
  RelayOutput relays[kMaxRelays];
  Event       events[kMaxEventsPerTick]; uint8_t n_events;
};

class Core {
 public:
  Result apply_config(const Config&);                       // validated, atomic swap at next tick
  Result set_override(RelayId, bool on, uint32_t ttl_s, uint64_t mono_ms);
  Result cancel_override(RelayId);
  Result rearm(RelayId);                                    // clear cutoff latch
  void   tick(const CoreInputs&, CoreOutputs&);             // pure function of state + inputs
  const  State& state() const;
};
}
```

Properties: no dynamic allocation after construction (fixed arrays), no I/O, no clock access except through `TimeInput`, deterministic given a sequence of inputs — enabling golden-sequence tests and property-based fuzzing.

## 2. Tasks, cores, priorities (D6)

| Task | Core | Prio | Period | Responsibility | TWDT |
|------|------|------|--------|----------------|------|
| `control` | 1 | 20 | 1 s tick (+ event-triggered) | Reads time/sensors snapshot, calls `core.tick`, applies GPIO outputs, queues events | **yes** (panic on 5 s starvation) |
| `cutoff` | 1 | 21 | 500 ms | **Independent ceiling watchdog** (§8). Shares *no* state/logic with `control`'s scheduler; reads GPIO readback, own monotonic counters; can force GPIO off directly | **yes** |
| `sensor` | 0 | 10 | 10 s | DS18B20 convert/read (RMT), TDS burst; writes to a lock-free snapshot | no (monitored by freshness) |
| `rtc` | 0 | 8 | 60 s + on-demand | DS3231 read, drift check vs SNTP, write-back | no |
| `net` (httpd workers, WS, mDNS, SNTP, WiFi events) | 0 | 5 | event | API, WS fan-out, provisioning | no |
| `ota` | 0 | 4 | on-demand | Download/verify/flash; yields every 4 KB | no |
| `housekeeping` | 0 | 3 | 10 s | Heap watermark, ring maintenance, flash flush, metrics cache | no |

Rules:
- The network side **cannot block** `control`/`cutoff`: communication is through a bounded single-producer/single-consumer queue (commands in) and atomic snapshots (state out). No mutexes shared with the HTTP path on the control side.
- Control inputs are read from the snapshot; if a snapshot is stale (> 3× its period) the core marks the sensor invalid.
- WiFi and `esp_http_server` run on core 0; `CONFIG_ESP_MAIN_TASK_AFFINITY` set so Arduino `loop()` is not used for control.
- Stack sizes: control 6 KB, cutoff 3 KB, sensor 4 KB, rtc 3 KB, housekeeping 3 KB; high-water marks exposed in `/api/v1/diag`.

## 3. Arbitration (what decides a relay's state)

Evaluated every tick per relay, **highest priority first**; first rule that yields a decision wins:

| Prio | Rule | Result | `reason` |
|------|------|--------|----------|
| 1 | Cutoff latch set | `off` | `cutoff_latched` |
| 2 | Config invalid / minimal safe mode | `fail_safe` | `config_invalid` |
| 3 | Active override (TTL not expired) | override state | `override` |
| 4 | `mode == "manual"` (hold) | `manual_state` | `manual_hold` |
| 5 | Time untrusted (`time_unknown`) and relay has a schedule | `fail_safe` | `fail_safe` |
| 6 | Time trusted and schedule present | in-window → `on`, else `off` | `schedule` |
| 7 | No schedule | `default_state` | `default` |

After arbitration the *cutoff counter* is updated with the final logical state; if the relay has `ceiling_s` and has been continuously on ≥ ceiling, the latch is set and the relay forced off (this happens in the `control` path too, in addition to the independent `cutoff` task which is the authoritative backstop).

Rationale for D10: in `time_unknown` the schedule cannot be evaluated, so scheduled relays hold their `fail_safe` state; but a human saying "pump off for 15 min" or "light on now" needs no wall-clock (TTL uses monotonic time) and is bounded by the ceiling, so it is honored (rule 3 precedes rule 5).

## 4. Time model (D11)

- Sources, in order of trust: RTC (valid) → SNTP (valid, within last 24 h) → none.
- `time_trusted = rtc_valid`. SNTP sync updates the RTC (writing UTC) and clears `time_unknown`.
- If the clock is trusted and SNTP differs from it by more than **5 s**, SNTP wins (event `time_corrected{delta_s}`). By more than **10 min**, SNTP is refused (it is unauthenticated): the board keeps its time, raises `rtc_drift_large`, and the hub corrects it with `POST /api/v1/time`. SNTP outside build time..2100 is always refused.
- Local time: POSIX TZ string from config (`device.tz`, e.g. `IST-5:30`, `CET-1CEST,M3.5.0,M10.5.0/3`); HAL converts `utc_s` with `localtime_r` after `setenv("TZ", …)`; core receives `local_sod_s` and `local_dow`. DST transitions are handled by the TZ rule; windows that span a skipped/duplicated hour behave as follows: *spring forward* — a window starting inside the skipped hour starts at the first valid second after; *fall back* — a window is evaluated against `local_sod_s`, so the repeated hour is treated as in-window twice (ceiling limits any overrun).
- `time_unknown` triggers: `lostPower()` or OSF at boot; RTC read failure for > 60 s; RTC year/sanity failure; time earlier than build timestamp; (v1 also had: cached schedule checksum failure — v2 handles config corruption separately, §10).
- `time_unknown` clears: valid SNTP sync (rewrites RTC) or manual `POST /api/v1/time {utc}` from an authenticated client (hub offers "set time from browser" in the tank page).

## 5. Schedule semantics

```
relay.schedule = { "windows": [ {"on":"HH:MM","off":"HH:MM","days":0..127}, … ] }   # ≤ 4 windows per relay
```

- Window active when local weekday bit set **for the day the window starts**.
- `on < off`: same-day window. `on > off`: overnight window; the part after midnight belongs to the *previous* day's bit. `on == off`: invalid (422).
- Multiple windows OR together (e.g. light morning and evening; CO2 on 1 h before light).
- Overlapping windows are legal (union).
- Resolution: 1 minute; evaluation each second so edges are within 1 s.
- The hub UI may present "offsets relative to another relay" (CO2 = light − 60 min) but compiles them to absolute windows before pushing; the device does not know relative schedules (keeps core trivial).
- Schedule edge handling on boot or config change: state is *recomputed from the clock* (not edge-triggered), so a device that boots mid-window immediately turns the relay on (subject to ceiling counter reset at boot).

## 6. Overrides and holds (D8)

- `override = { relay, state, ttl_s (1..86400), source ("hub"|"local-ui"|"api"), id }`.
- Stored in RAM only, keyed per relay (one active override per relay; a new one replaces the old). Reboot clears all overrides (safe default: schedule resumes).
- Expiry measured on monotonic clock (immune to RTC changes). `ttl_s == 0` is not allowed; "until next schedule edge" is a hub-side convenience that computes a TTL from the schedule.
- `override.state == "on"` still starts the ceiling counter; a trip latches (§8).
- A **hold** is `mode: "manual", manual_state: "on"|"off"` in config (persistent, revisioned, audited). It disables the schedule for that relay until set back to `auto`. Hub UI presents it as "Hold on/off (until I turn it back to auto)" with a warning when a ceiling exists.
- Cancelling an override: `DELETE /api/v1/relays/{name}/override`.
- Events: `override_started{relay,state,ttl_s,source}`, `override_ended{relay,reason: expired|cancelled|replaced|cutoff}`.

## 7. Relay output stage

- On boot, before any other init, configure all pins from a compact **pin table** read from NVS (`cfg/pins`: name, gpio, coil_active, contact, fail_safe) and drive each to its fail-safe logical state. The pin table is written whenever a config is applied (kept separate and tiny so it can be read before JSON parsing).
- GPIO drive: `gpio_set_level` after `gpio_set_direction(GPIO_MODE_OUTPUT)`; **set level before enabling output** to avoid a glitch (`gpio_set_level` then `gpio_set_direction`), using `GPIO.out_w1ts/w1tc` registers if needed.
- No PWM/servo in v1 (schema `kind` enum reserves `servo`).
- Output glitch policy on config apply: relays whose `(gpio, coil_active, contact)` are unchanged are not re-driven; changed pins are first driven to the *new* fail-safe state then handled by the next tick.
- **Pins are chosen in the web app and must survive power loss:** the applied config and pin table are committed to NVS before the config is acknowledged, and a failed write rejects the config.
- **A pin no longer used is released:** before the new pin is driven, drive the old one to its relay's fail-safe level and then set it to input, so two outputs are never left driving the same load.
- Anti-chatter: a relay is not toggled more often than once every 2 s by the schedule/override paths (cutoff and fail-safe bypass this). Min-on/min-off times are config fields (`min_on_s`, `min_off_s`, default 0) for compressors/heaters.

## 8. Ceiling and latch — the independent backstop (D9)

Two implementations on purpose:

1. **In core** (`ceiling.cpp`): updates the per-relay on-counter from arbitration results; on trip sets `latched = true`, emits `cutoff_tripped{relay,on_s,ceiling_s}`.
2. **`cutoff` task** (separate file `cutoff_task.cpp`, separate data structures, no core calls):
   - Every 500 ms reads **actual GPIO levels** (`gpio_get_level`), maps to logical `on` with the same wiring rule, and tracks `on_since_mono_ms` per relay.
   - If `on` continuously for ≥ `ceiling_s` (read from an immutable snapshot of the *applied* config pointer — an atomic pointer swap, never edited in place), it drives the GPIO to the logical-off physical level **directly** and sets an atomic `latch[relay]` flag that the core must honor (core reads it each tick; if the core disagrees it logs `cutoff_disagreement`).
   - Also enforces **compiled hard limits**: `HARD_MAX_CEILING_S[kind]` (light 16 h, co2 8 h, heater 6 h, pump none, generic 24 h) — even if config says larger or null for those kinds, the cutoff task uses `min(config, hard limit)`. Pumps (`kind: "pump"`) may have `ceiling_s: null`. One exception: a light set to stay on (no schedule, resting state on) with no shorter auto-off of its own is not cut at all.
- **Latch release**: (a) next schedule *on-edge* if `mode == auto`; (b) `POST /api/v1/relays/{name}/rearm`; (c) a new override (explicit human action). Releasing resets the counter.
- Counter reset: when the relay is observed `off` for ≥ 5 s the counter resets (prevents rapid toggling from extending beyond a ceiling).
- Boot: counters start at 0 at each boot (a power cycle cannot be used to evade the ceiling in a *safe* direction because boot also resets to fail-safe-first; documented limitation: repeated reboots can extend the *continuous* on-time by up to one ceiling per boot; mitigated by logging reboot counts and the hub alert on `boot_count_5min > 3`).

## 9. Config persistence (A/B slots)

- `cfg` namespace keys: `a`, `b` (blobs, ≤ 6 KB each, compact JSON), `a_meta`, `b_meta` (`{rev:u32, crc32:u32, len:u16}`), `active` (`'a'|'b'`), `pins` (pin table).
- Apply sequence: parse → validate (schema + semantic) → serialise canonical JSON → write to the **inactive** slot → write meta → fsync-equivalent `nvs_commit` → write `active` → swap pointer for the control task at the next tick boundary → emit `config_applied{rev, hash}`.
- Boot: read `active` slot; verify CRC and re-validate; if invalid try the other slot (older rev); if both invalid → **minimal safe mode**: pin table only, every known relay at `fail_safe`, `config_invalid` warning, state `config_rev = 0`. The hub sees `rev 0 < intended` and re-pushes.
- Wear: config writes are rare (user edits); NVS wear leveling is ample; a rate limit of 12 writes/hour protects against buggy hubs (`429 config_rate_limited`).
- Hash: `sha256(canonical_json)` truncated to 16 hex; used by the hub for drift detection.

## 10. Config validation (device-side, authoritative)

Rejection reasons (HTTP 422 `validation_failed` with JSON pointers):

- unknown `schema` version; payload > 6 KB; > 8 relays; > 4 windows per relay; > 4 sensors.
- relay `name` not `^[a-z][a-z0-9_]{0,15}$` or duplicate; `kind` not in enum.
- `gpio` not in allowed list; duplicate gpio; gpio shared with sensor/I²C pins.
- `coil_active` ∉ {LOW, HIGH}; `contact` ∉ {NO, NC}.
- `fail_safe`/`default_state` ∉ {on, off}; `fail_safe` required (no default).
- `ceiling_s` present but < 60 or > hard limit for kind (null allowed only for kinds without hard limit).
- window `on == off`; time not `HH:MM`; `days` outside 1..127.
- `tz` not parseable by POSIX TZ parser.
- `rev` ≤ current rev (409 `stale_rev` unless same hash → 200 idempotent).
- Semantic warnings (accepted, reported in response `warnings[]`): scheduled window exceeds ceiling; heater without hardware-backstop acknowledgement flag; `fail_safe: on` on a `heater` kind.

## 11. Sensors and validity

- Sensor task writes `{value, valid, ts_mono}` into a double-buffered snapshot.
- `valid=false` when: read error/CRC, out of limits, stale > 3 periods, TDS reference temp invalid.
- Debounce: `sensor_invalid` event after 3 consecutive failures; `sensor_ok` after 2 consecutive successes.
- The hub's alert engine owns thresholds (temperature range etc.); the device only reports validity. (Future thermostat control lives in the core and consumes only `valid` readings.)

## 12. Rings

- **History ring** (RAM, optionally `RTC_NOINIT_ATTR` to survive soft resets): 1440 entries × 10 B = 14.4 KB. Entry: `{t_s:u32, temp_cC:int16, tds_ppm:u16, flags:u8, reserved:u8}`. Timestamp `t_s` is UTC when trusted, else `boot-relative` with flag bit `rel`. Written once per minute (mean of the six 10 s samples).
- **Event ring** (RAM): 64 entries `{seq:u32, t_s, type:u8, a:u16, b:u16, text[24]}`; `seq` monotonic within a `boot_id`; `boot_id` random u32 generated at boot and stored in `sys` with a boot counter.
- Both rings are readable by `GET /history` and `GET /events` with `since` cursors; the hub resumes using `(boot_id, seq)` and `t_s`.

## 13. Boot sequence

```
t=0       ROM + bootloader (rollback check)
t≈50ms    app_main:
          1. watchdog init, brownout, reset-reason capture
          2. GPIO: read pin table (NVS cfg/pins) → drive every relay to fail-safe level
          3. start `cutoff` task with fail-safe-only config (so ceilings are enforced immediately)
          4. RTC init (I²C), read; set time_unknown flag if untrusted
          5. load config (A/B), validate → core.apply_config  (or minimal safe mode)
          6. start `control` task (ticks)  → relays now follow arbitration
t≈500ms   7. start sensor/rtc/housekeeping tasks
          8. WiFi connect (station creds from NVS `net`); if none or fail for 90 s → SoftAP provisioning mode (control keeps running)
          9. mDNS, SNTP, HTTP/WS servers
          10. OTA self-test timer (mark_valid after criteria in §15)
```

Relay state is correct from step 2 on; networking is entirely optional for steps 1–6.

## 14. Reserved: thermostat control (not v1)

Schema reserves `relay.control = { "type": "thermostat", "sensor": "water_temp", "setpoint_c": 25.0, "hysteresis_c": 0.5, "max_on_s": … }`. Core arbitration slot 6.5 would insert after schedule. Preconditions for enabling: sensor valid, TWDT healthy, hardware backstop acknowledged. Not implemented in v1; schema validation rejects it until the firmware advertises `capabilities: ["thermostat"]`.

## 15. OTA state machine (device side)

```
IDLE → DOWNLOADING (HTTP GET with Range support, 4 KB chunks, SHA-256 streaming)
     → VERIFYING (size, sha256 matches request; ECDSA P-256 signature over sha256 verified with compiled public key)
     → WRITTEN (esp_ota_end) → set_boot_partition → REBOOT
     → PENDING_VERIFY (new image running)
         self-test OK within 180 s → esp_ota_mark_app_valid_cancel_rollback() → event ota_applied
         else reboot → bootloader rollback → event ota_rolled_back (next boot)
```

Self-test criteria (all must hold for 60 s consecutively within the 180 s window): control and cutoff tasks ticking and TWDT-fed; config loaded (not minimal safe mode, unless the previous image also was); RTC readable; WiFi connected; HTTP server answered at least one authenticated request (the hub's resync counts) **or** hub unreachable but WiFi up for 180 s (configurable policy `ota.require_hub`, default false).

Guards: refuse to start OTA while any relay override is active *and* a relay is `on` with ceiling < 10 min remaining? (policy: OTA is allowed anytime; relays hold state across reboot because step 2 drives fail-safe — so hub schedules rollouts for low-risk windows (default 03:00 local) and warns for heater relays.)

## 16. Resource budgets

| Resource | Budget |
|----------|--------|
| Flash app | ≤ 1.3 MB per slot |
| IRAM/DRAM static | ≤ 110 KB DRAM static |
| Heap at steady state | ≥ 120 KB free; floor alarm at 60 KB; shed WS at 45 KB; reboot-on-low (< 20 KB) as last resort |
| HTTP | max open sockets 6, backlog 4; request body ≤ 6 KB (config), ≤ 512 B others; response buffers pooled (4 × 2 KB) |
| WebSocket | max 4 clients (hub 1 + browsers 3); per-client send queue 8 messages, drop-oldest for `sample`, never drop `relay`/`event` (close client on overflow) |
| JSON | ArduinoJson static docs: config 8 KB, state 3 KB, events 2 KB, reused under a mutex held ≤ 5 ms; no `String` class in hot paths |
| mDNS | single hostname + `_tankctl._tcp` service with TXT `{id, fw, schema, api=1}` |
| Logging | Serial 115200; log levels by compile flag; ring of last 4 KB retrievable via `/api/v1/diag/log` |

## 17. Directory layout (firmware repo tree)

```
firmware/
  platformio.ini            # envs: esp32 (arduino+idf), native (unit tests), sim (shared lib)
  core/                     # pure C++17, zero platform includes
    include/tankctl/*.h
    src/config.cpp schedule.cpp arbitration.cpp override.cpp ceiling.cpp timetrust.cpp events.cpp
    c_api.cpp               # extern "C" for cffi
  hal/                      # interfaces + native fakes
  shell_esp32/              # platform code
    gpio_out.cpp cutoff_task.cpp control_task.cpp sensor_task.cpp rtc_ds3231.cpp
    storage_nvs.cpp rings.cpp net_wifi.cpp http_api.cpp ws_hub.cpp provisioning.cpp ota.cpp metrics.cpp
    ui/ (index.html, app.js, style.css → gzip → LittleFS)
  schema/                   # generated validators + tables (checked in, regenerated by tools/gen)
  test/                     # Unity tests for core; golden-sequence files
  tools/                    # simulator (python), codegen, signing
```
