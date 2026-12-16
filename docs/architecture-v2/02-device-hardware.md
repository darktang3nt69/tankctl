# 02 — Device Hardware

## 1. Bill of materials (per tank)

| Item | Part | Notes |
|------|------|-------|
| MCU | ESP32-WROOM-32D/E dev board (4 MB flash) | 3.3 V logic. Use boards that expose GPIO 21/22/23/25/26/27/32/33/34 |
| RTC | DS3231 module (I²C, 0x68) | **CR2032 non-rechargeable**. Many cheap modules include a charging circuit for LIR2032; remove the charging resistor/diode or buy a module without it — a charged CR2032 can leak. Battery life ≈ 5–8 years |
| Temperature | DS18B20 waterproof probe + 4.7 kΩ pull-up to 3V3 | One-wire on GPIO 23 (RMT driver) |
| TDS | Analog TDS probe + conditioning board (0–2.3 V out) | GPIO 34 (ADC1_CH6, input-only, usable with WiFi on) |
| Relays | 2/4/8-channel opto-isolated relay board, 5 V coil, **active-low inputs** typical | Separate 5 V supply for coils; common ground with ESP32; **JD-VCC jumper removed** if using an isolated supply (check module) |
| Power | 5 V / ≥ 2 A regulated supply (USB) for ESP32 + relay coils | Brownout detector enabled in firmware (`CONFIG_ESP_BROWNOUT_DET_LVL` 2.43 V) |
| Hardware backstops | Standalone thermostat/cutoff for heater (e.g. STC-1000 style) on the heater line; surge protection | Mandatory for any heater (see §6) |
| Status | LED on GPIO 2 (built-in on many boards) | Optional |
| Enclosure | IP-rated box, strain relief, drip loop | Mains side separated from low voltage |

## 2. Pin map (default; all assignable in config within the allowed list)

| Function | GPIO | Reason |
|----------|------|--------|
| Relay 1 `light` | 26 | Output-capable, not a strapping pin |
| Relay 2 `pump` | 27 | Output-capable, not a strapping pin (**v1 default 12 is a strapping pin — MTDI selects flash voltage; avoid**) |
| Relay 3 `co2` | 25 | Output-capable |
| Relay 4 `heater` | 33 | Output-capable |
| Relay 5–8 | 32, 13, 14, 16 | Optional extra channels |
| DS18B20 data | 23 | RMT one-wire |
| TDS analog in | 34 | ADC1 only; input-only pin |
| I²C SDA / SCL (DS3231) | 21 / 22 | Default I²C pins |
| Status LED | 2 | Strapping pin but only drives LED; boot-safe |
| Usable with care | 2, 5, 12 (strapping: a relay board pulling 12 high stops the boot; 5 pulses at boot; 2 can block flashing) | The app warns |
| Reserved / never use | 0 (BOOT button), 1 and 3 (USB serial), 15; 6–11 (SPI flash); 34–39 (input-only, as outputs) | |

Allowed relay output pins compiled into firmware: `{2, 4, 5, 12, 13, 14, 16, 17, 18, 19, 25, 26, 27, 32, 33}`. `PUT /config` rejects other pins (`422 pin_not_allowed`). A build flag `TANKCTL_ALLOW_UNSAFE_PINS` exists for bench work only and sets a `unsafe_pins` warning flag in state.

ADC note: ADC2 shares with WiFi; TDS must be on ADC1 (GPIO 32–39). GPIO 32/33 used as relay outputs are fine (digital).

## 3. Relay wiring and the logical/physical mapping (D7)

A relay board gives each channel a coil input and a contact set (COM, NO, NC). The firmware reasons in **logical state**: `on` = *load energised*. The mapping to GPIO level is:

```
coil_energised = (logical_on XOR contact_is_NC)
gpio_level     = coil_energised ? coil_active_level : !coil_active_level
```

| Wiring | contact | Load is "on" when | Coil when logical on | Coil when logical off | MCU dead / pin floats |
|--------|---------|-------------------|----------------------|-----------------------|-----------------------|
| Load on NO | `NO` | contact closed | energised | de-energised | load **off** |
| Load on NC | `NC` | contact closed (coil de-energised) | de-energised | energised | load **on** |

**Rule of thumb** (encoded in the hub's relay presets, see 06 §9):
- `light`, `co2`, `heater`: wire on **NO**, `fail_safe: off` — if the controller dies the load is off.
- `pump`/`filter`: wire on **NC**, `fail_safe: on`, `default_state: on` — if the controller dies the pump runs.

Floating GPIOs at power-up: pull resistors on the relay board inputs (typically pull-up to the inactive level for active-low boards) keep coils de-energised until firmware drives them. Firmware drives every *known* relay pin to its fail-safe level within the first ~100 ms of `app_main` (before WiFi). Unknown pins (no valid config yet) rely on this hardware default — acceptance test in 09 §6 (HIL-1).

Active-low boards: `coil_active: "LOW"`. Optocoupler boards with 3.3 V-incompatible inputs need a transistor driver or a 3.3 V-capable board; verify `V_IL`/`V_IH`.

## 4. Sensors

### DS18B20
- Resolution 12-bit (750 ms conversion), read by a sensor task using the RMT-based one-wire driver (no interrupt masking).
- CRC check each read; `85.0 °C` (power-on default) and `-127 °C` rejected as invalid.
- Valid range from config `limits.temp_valid_{min,max}_c` (default 1–45 °C). Out of range → `valid=false`, event `sensor_invalid` after 3 consecutive bad reads; `sensor_ok` on recovery.
- v1's "temperature == 0 means invalid" hack is replaced by explicit `valid`.
- Calibration: `offset_c` (additive) per sensor in config.

### TDS
- 16-sample burst, median filter, 10 s period; ADC 12-bit attenuation 11 dB (0–3.1 V), per-device calibration with `adc_cal` (esp_adc_cal characterisation).
- Temperature compensation: `ec25 = ec / (1 + 0.02·(T − 25))`; `tds_ppm = k · ec25_mapped` with default `k=0.5` (config `tds.k`). If the referenced temperature sensor is invalid, TDS is reported `valid=false` (do not compensate with a stale/zero temperature).
- Probe unavailable (voltage pegged at rail or 0) → `valid=false`.
- Calibration procedure (hub UI wizard): user places probe in a known solution (e.g. 342 ppm NaCl), hub reads raw `mv` from state, computes `k`, pushes config.

### Pressure
v1 backend accepted a `pressure` metric but no ESP32 sensor exists. v2 keeps the metric key in the schema (`sensors[].kind: "bmp280"` reserved) but no firmware support in v1.

## 5. Time hardware

- DS3231 stores **UTC**; I²C reads at boot and every 60 s drift-check against SNTP when available.
- `OSF` (oscillator-stop flag) and `lostPower()` both mark the RTC untrusted; a successful SNTP sync rewrites the RTC and clears OSF.
- Sanity: year in [2025, 2099]; temperature register readable; time not earlier than firmware build timestamp.
- Optional square-wave 1 Hz output to a GPIO for drift measurement in soak tests (not used in production).
- Accuracy: ±2 ppm (≈ 1 min/yr) for DS3231; schedule jitter negligible.

## 6. Hardware safety backstops (not optional for heaters)

Software layers can all fail together (power glitch, flash corruption, bug in core). The design therefore expects at least:

1. **Relay wiring that fails safe** (§3).
2. **Independent thermostat** on the heater line set a few °C above the target; it cannot be reached by software.
3. **Fuse/RCD** on mains side; heater on a GFCI outlet.
4. **ESP32 task watchdog + brownout reset**: a hung control task resets the chip; relays fall to hardware default until firmware boots.
5. **Optional**: a mechanical/plug-in timer on lights for those who want belt-and-braces.

The architecture docs state these as installation requirements for the `heater` kind; the hub UI shows a one-time acknowledgement when a relay of kind `heater` is created.

## 7. Flash layout (4 MB) and partition table

```
# Name,    Type, SubType, Offset,   Size
nvs,       data, nvs,     0x9000,   0x5000   # 20 KB
otadata,   data, ota,     0xE000,   0x2000
app0,      app,  ota_0,   0x10000,  0x180000 # 1.5 MB
app1,      app,  ota_1,   0x190000, 0x180000 # 1.5 MB
ui,        data, spiffs,  0x310000, 0xE0000  # 896 KB LittleFS: gzipped mini-UI
coredump,  data, coredump,0x3F0000, 0x10000  # 64 KB
```

- Firmware image budget: ≤ 1.3 MB (warn at 1.2 MB in CI).
- Rollback: bootloader built with `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y`; new image boots in `ESP_OTA_IMG_PENDING_VERIFY`.
- Coredump to flash lets us read crash dumps via `/api/v1/diag/coredump` (authenticated, base64) for post-mortem.
- NVS namespaces: `cfg` (A/B config slots), `net` (WiFi creds), `auth` (token hash/token), `sys` (boot counter, last reset reason, rollout state), `cal` (sensor calibration if not in config).

## 8. Power and thermal

- Active draw: WiFi on ≈ 80–160 mA at 3.3 V; relay coils 70–90 mA each at 5 V. Budget 2 A supply for 8 channels.
- Do not power relay coils from the ESP32 3V3 rail.
- Add 470–1000 µF bulk capacitor at the ESP32 5 V input; WiFi TX bursts cause brownout resets otherwise.
- Enclosure ventilation if more than 4 coils are energised long-term.

## 9. Installation checklist (printed in the hub "Add tank" wizard)

1. Mount probe and cable drip loops; no mains near the ESP32 side of the box.
2. Wire each load via NO or NC per the preset table.
3. Insert CR2032 in DS3231 (verify no charging circuit).
4. Power on; connect to the `TankCtl-XXXX` WiFi; open `192.168.4.1`; enter WiFi and the enrollment code.
5. In the hub, confirm the tank appears online with `time_trusted: true`.
6. Run the **relay self-check** wizard (energises each relay for 2 s while you confirm the right load reacts).
7. Pull the plug test: unplug the ESP32; confirm each load goes to its fail-safe state.
