# 06 — Fail-Safe Relay Stack

Source design: `docs/superpowers/specs/2026-08-30-fail-safe-relay-stack-design.md` and plan `.../plans/2026-08-30-fail-safe-relay-stack-plan.md` (commit `57c4af2`). Tests: `tests/test_fail_safe_relay_contract.py`, `tests/test_phase5_multi_relay.py`.

## Why

A tank relay stuck **on** (heater, light) or **off** (filter pump) can kill livestock. A design that needs the backend/WiFi/clock to do the right thing is unsafe. Principle: *the backend owns intent; the device owns execution and never needs network permission to do the safe thing.*

## Four sub-projects

| | Scope | Status |
|-|-------|--------|
| A | Per-relay contract in DB/domain/API/service | Implemented |
| B | ESP32 firmware safety stack (Layers 1–4) | Implemented; **RTC hardware unverified** (DS3231 not yet received at time of writing) |
| C | MQTT ACL + per-device credentials | Implemented |
| D | Migration housekeeping (models = schema source) | Done (dead migration files removed) |

Explicitly dropped: splitting control-plane/data-plane for telemetry (no evidence of load pain).

## A — Per-relay contract

Every relay row has:
- `fail_safe_default` (`on|off`) **required, no default** — forces a conscious decision per relay. API request must include the key.
- `cutoff_ceiling_seconds` (`int > 0` or `null`) — key required, value nullable. `null` = no cutoff (fails open, e.g. pump/filter).

Defaults on registration: `light` → fail-safe **off**, no ceiling initially; `pump` → fail-safe **on**, no ceiling.

**Dynamic light ceiling**: whenever a light schedule is created/updated, `SchedulingService._recompute_light_ceiling` sets `light.cutoff_ceiling_seconds = ((off − on) mod 86400) + LIGHT_CEILING_GRACE_SECONDS (1800)` and calls `push_config_to_device`. Handles overnight schedules. Silently skipped if no `light` relay. Best-effort: failure is logged, does not roll back the schedule.

Other relays (heater, CO2...) keep the flat ceiling set at provisioning.

## B — Firmware layers (ESP32)

1. **RTC (DS3231, I²C SDA21/SCL22)** — read at boot. `lostPower()` or missing chip ⇒ untrusted time ⇒ Layer 4. NTP success writes time to the RTC and clears this half.
2. **Local schedule engine** (`runSchedule`, ~1 s tick) — reads the **RTC directly** (never NTP/system time), compares with the light on/off schedule cached in NVS, drives the light GPIO. Works with no WiFi/MQTT once cached. No cached schedule ⇒ light stays at `fail_safe_default`. Schedule is acquired by HTTP `GET /devices/{id}/schedule` at boot or via `set_schedule`.
3. **Hard-cutoff watchdog** (`checkCutoffWatchdog`, own 1 s timer + own `onSinceMs` counters) — deliberately shares no logic with Layer 2. For any relay with a positive ceiling it tracks continuous-on time however it was turned on (schedule, command, boot default) and forces GPIO off at the ceiling.
4. **`time_unknown`** — trigger: RTC untrusted **or** cached schedule fails checksum. Effect: `applyFailSafeDefaults()` immediately on all relays; heartbeat `status:"time_unknown"`; Layer 2 skipped (no guessing). Exit: NTP sync (RTC half) and/or freshly saved schedule (checksum half).

Per-relay fields persist in NVS (`Preferences` namespace `tankctl`, key `relays`) so the contract survives reboot with no network. Missing `fail_safe_default` in a legacy blob ⇒ `on` for relay named `pump`, else `off`.

## Backend's role in `time_unknown`

`HeartbeatHandler` passes `payload["status"]` to `DeviceService.handle_heartbeat` → `Device.mark_time_unknown()` (status `time_unknown`, refresh `last_seen`). Caveat: `check_device_health` (every 30 s) sees `status == "time_unknown"` with a fresh `last_seen` as "should be online but isn't", calls `mark_online()` and emits `device_online`; the next 30 s heartbeat flips it back to `time_unknown`. So the status can flap and spurious `device_online` events/alerts can fire while a device is in `time_unknown` ([10](10-known-issues-and-gaps.md)). The periodic reconciler only acts on `status == "online"` devices, so it runs during the flapped windows and on heartbeat/reported messages.

## C — MQTT ACL

Per-device creds + ACL confine each device to `tankctl/<device_id>/#`. `tools/verify_mqtt_acl.py` exercises it (a device must not read/write another device's subtree). `mosquitto.conf` `allow_anonymous false`. Backend retains `#`.

## What's still open here

- DS3231 behaviour (`lostPower`, epoch conversion 2000 vs 1970 base) is documented in firmware comments as needing hardware confirmation.
- Config push payload shape mismatch (backend dict vs firmware `{"relays":[...]}`), so ceilings computed by A may never reach B ([05](05-mqtt-and-device-protocol.md), [10](10-known-issues-and-gaps.md)).
- Light schedule changes on the backend reach the device only through the config push (ceiling) and the device's own HTTP pull; backend never sends `set_schedule`.
- Backend-side light scheduling (cron → desired state → command) and device-side Layer 2 both exist; they should agree on times, but nothing reconciles them if they diverge (clock drift is exactly what Layer 1 exists to bound).
