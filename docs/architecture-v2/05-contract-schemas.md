# 05 — Contract and Schemas

The **JSON Schema** files in `contract/` (repo root) are the single source of truth (D16). Everything else is generated.

```
contract/
  config.schema.json        # relay/sensor/device config (schema 1)
  state.schema.json         # GET /state, WS hello
  event.schema.json         # event ring entries / WS events
  sample.schema.json        # history samples
  api-errors.schema.json
  hub-api.openapi.yaml      # hub REST (FastAPI emits; checked in for the SPA/codegen)
  fixtures/                 # valid + invalid examples used by every language's tests
```

Generation targets:

| Target | Tool | Output |
|--------|------|--------|
| Hub models | `datamodel-code-generator` (pydantic v2) | `hub/app/contract/models.py` |
| SPA types | `json-schema-to-typescript` + `openapi-typescript` | `web/src/contract/*.ts` |
| Device validator tables | custom script `tools/gen_validators.py` | `firmware/schema/validators.{h,cpp}` — enums, ranges, regexes as constexpr tables; semantic checks are hand-written in core |
| Docs | `json-schema-for-humans` | `docs/architecture-v2/generated/` (optional) |

CI step "contract-check": regenerate, `git diff --exit-code`; run every fixture through (a) pydantic, (b) native core validator, (c) the simulator `PUT /config`; all three must agree on valid/invalid *and* on the set of JSON pointers reported for invalid fixtures.

## 1. Conventions

- Field names `snake_case`; durations suffixed `_s`, `_ms`; temperatures `_c`.
- Enumerations lowercase strings, except `coil_active` (`LOW`/`HIGH`) and `contact` (`NO`/`NC`) which mirror hardware vocabulary.
- All objects `additionalProperties: false` **in config** (typos must fail) and `true` in state/event (forward compatibility).
- Times of day are `"HH:MM"` 24 h local; days are a 7-bit mask (bit0=Mon … bit6=Sun; 127 = daily).
- Revision numbers are non-negative integers; `0` means "no config".

## 2. Config document (schema 1)

```json
{
  "schema": 1,
  "rev": 12,
  "device": {
    "id": "tank1",
    "tz": "IST-5:30",
    "metrics_open": false
  },
  "relays": [
    {
      "name": "light",
      "kind": "light",
      "gpio": 26,
      "coil_active": "LOW",
      "contact": "NO",
      "default_state": "off",
      "fail_safe": "off",
      "ceiling_s": 23400,
      "min_on_s": 0,
      "min_off_s": 0,
      "mode": "auto",
      "manual_state": null,
      "schedule": { "windows": [ { "on": "14:00", "off": "20:00", "days": 127 } ] },
      "control": null
    },
    {
      "name": "pump",
      "kind": "pump",
      "gpio": 27,
      "coil_active": "LOW",
      "contact": "NC",
      "default_state": "on",
      "fail_safe": "on",
      "ceiling_s": null,
      "mode": "auto",
      "manual_state": null,
      "schedule": null
    }
  ],
  "sensors": [
    { "id": "water_temp", "kind": "ds18b20", "gpio": 23, "offset_c": 0.0 },
    { "id": "tds", "kind": "tds_adc", "gpio": 34, "k": 0.5, "temp_from": "water_temp" }
  ],
  "limits": { "temp_valid_min_c": 1.0, "temp_valid_max_c": 45.0 },
  "ack": { "heater_backstop": false }
}
```

### Field reference

#### `device`
| Field | Type | Req | Notes |
|-------|------|-----|-------|
| `id` | string `^[a-z0-9][a-z0-9-]{0,31}$` | yes | Must equal device's enrolled id (409 `id_mismatch` otherwise) |
| `tz` | string (POSIX TZ) | yes | Default `UTC0` |
| `metrics_open` | bool | no | Default false |

#### `relays[]`
| Field | Type | Req | Notes |
|-------|------|-----|-------|
| `name` | `^[a-z][a-z0-9_]{0,15}$` | yes | Unique; used in URLs/metrics/events |
| `kind` | `light|pump|co2|heater|generic` (+ reserved `servo`) | yes | Determines hard limits and hub presets |
| `gpio` | int from allowed list | yes | See 02 §2 |
| `coil_active` | `LOW|HIGH` | yes | Level that energises the coil |
| `contact` | `NO|NC` | yes | Where the load is wired (D7) |
| `default_state` | `on|off` | yes | Used when no schedule and mode=auto |
| `fail_safe` | `on|off` | **yes, no default** | Logical state forced when time/config untrusted or at boot |
| `ceiling_s` | int 60..86400 or null | yes (key required) | null only if kind has no hard limit (`pump`, `generic` with ack) |
| `min_on_s`, `min_off_s` | int 0..3600 | no | Anti-chatter |
| `mode` | `auto|manual` | yes | `manual` = hold at `manual_state` |
| `manual_state` | `on|off|null` | iff mode=manual | |
| `schedule` | object or null | yes | `{windows:[{on,off,days}] }` ≤ 4 |
| `control` | null (v1) | no | Reserved (thermostat) |

#### `sensors[]`
| Field | Type | Notes |
|-------|------|-------|
| `id` | `^[a-z][a-z0-9_]{0,15}$` | Unique |
| `kind` | `ds18b20|tds_adc` (+ reserved `bmp280`) | |
| `gpio` | int | ds18b20: 23 default; tds_adc: ADC1 pin 32–39 |
| `offset_c` | number −5..5 | ds18b20 only |
| `k` | number 0.1..2.0 | tds_adc scale |
| `temp_from` | sensor id | tds_adc compensation source |

#### `limits`
`temp_valid_min_c` (−5..20), `temp_valid_max_c` (25..60).

#### `ack`
`heater_backstop` — user acknowledged the hardware backstop requirement (hub UI sets after a checklist); required `true` for any `heater` relay with `ceiling_s` > 6 h or null (ceiling null forbidden for heater anyway).

## 3. Hard limits (compiled; part of the contract)

| Kind | Max `ceiling_s` | `ceiling_s` null allowed | Recommended `fail_safe` | Recommended contact |
|------|-----------------|--------------------------|-------------------------|---------------------|
| light | 57600 (16 h) | no | off | NO |
| co2 | 28800 (8 h) | no | off | NO |
| heater | 21600 (6 h) | no | off | NO |
| pump | none | yes | on | NC |
| generic | 86400 (24 h) | yes with `ack.generic_unbounded` | off | NO |

The hub presets enforce recommendations; the device only enforces the hard limits.

## 4. State document

See [04](04-device-api.md) §4 for the full example. Required top-level keys: `schema, boot_id, uptime_s, fw, time, config, relays, sensors, net, health`. Per-relay object invariants (asserted by contract tests):

- `reason == "override"` ⟺ `override != null`.
- `reason == "cutoff_latched"` ⟺ `latched == true` ⟹ `on == false`.
- `reason == "fail_safe"` ⟹ `on == (relay.fail_safe == "on")`.
- `ceiling_remaining_s == null` ⟺ `ceiling_s == null` or relay off.
- `time.trusted == false` ⟹ no relay has `reason == "schedule"`.

## 5. Event schema

```json
{ "seq": 147, "t": "2026-12-14T09:10:00Z", "type": "relay_changed",
  "data": { "relay": "light", "on": true, "reason": "schedule" } }
```

Per-type `data` payloads:

| type | data |
|------|------|
| `boot` | `{reset_reason, boot_count, fw}` |
| `config_applied` | `{rev, hash}` |
| `config_rejected` | `{rev, errors:[pointer…]}` |
| `relay_changed` | `{relay, on, reason}` |
| `override_started` | `{relay, state, ttl_s, source, id}` |
| `override_ended` | `{relay, reason}` |
| `cutoff_tripped` | `{relay, on_s, ceiling_s, source: "core"|"task"}` |
| `cutoff_rearmed` | `{relay, how: "edge"|"api"|"override"}` |
| `cutoff_disagreement` | `{relay, core_on, task_on}` |
| `time_untrusted` | `{cause}` |
| `time_trusted` | `{source}` |
| `time_corrected` | `{delta_s}` |
| `sensor_invalid` / `sensor_ok` | `{sensor, cause?}` |
| `wifi_connected` / `wifi_lost` | `{rssi?, reason?, down_s?, restarted?}` — `restarted`: the device rebooted itself after 10 min without Wi-Fi (only if Wi-Fi had been up, and no manual switch or tripped cutoff was in force) |
| `ota_*` | `{version, error?}` |
| `heap_low` | `{free, min}` |
| `warning` | `{code, message}` |

## 6. Sample schema

Device history: `{t, <sensor_id>: number|null …, flags}`. Live WS sample: `{water_temp:{v,valid}, tds:{v,valid}, rssi}`. Hub stores `(tank_id, ts, temp_c, tds_ppm, flags)` (hub DDL in 06 §5).

## 7. Versioning rules

1. `schema` bumps only for changes older firmware must reject (new required field, changed semantics).
2. Adding optional fields to **state/event/sample** is always non-breaking.
3. Adding optional fields to **config** is non-breaking only if absent ⟹ old behavior; otherwise bump `schema`.
4. Hub keeps a compat table `schema → min fw`; before pushing config it calls `GET /info` and **down-converts** (drops unsupported optional fields) or refuses with a UI message "update firmware first".
5. Deprecations live ≥ 2 minor firmware versions.

## 8. Canonicalisation and hashing

Canonical form: UTF-8, keys sorted lexicographically, no insignificant whitespace, numbers in shortest round-trip form, arrays preserve order, `rev` **excluded** from the hash (so the hash identifies content, not revision). `hash = hex(sha256(canonical))[:16]`. Hub and device compute the same hash; fixtures include expected hashes.

## 9. Hub API contract

The hub API (06 §12) is described by an OpenAPI document emitted by FastAPI; the SPA types come from it. Hub models for config reuse the generated config models verbatim; the hub never invents device fields.

## 10. Example fixtures (checked in)

| Fixture | Purpose |
|---------|---------|
| `config.valid.minimal.json` | one relay, no sensors |
| `config.valid.full.json` | 4 relays, 2 sensors, windows spanning midnight |
| `config.invalid.dup_gpio.json` | pointer `/relays/1/gpio` code `duplicate` |
| `config.invalid.unsafe_pin.json` | gpio 12 → `pin_not_allowed` |
| `config.invalid.ceiling_null_light.json` | light with null ceiling → `ceiling_required` |
| `config.invalid.window_equal.json` | on==off |
| `config.edge.overnight.json` | 22:00→06:00 days=1 (Mon night) |
| `state.invariants.*.json` | state docs violating each invariant |
