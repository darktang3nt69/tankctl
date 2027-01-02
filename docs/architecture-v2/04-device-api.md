# 04 — Device API

Base path `/api/v1`. Content-Type `application/json; charset=utf-8`. All times are UTC ISO-8601 unless a field says `local`. All endpoints except `GET /api/v1/info`, `GET /` (UI), `/metrics` (configurable) and the provisioning portal require `Authorization: Bearer <device token>`.

## 1. Discovery (mDNS)

- Hostname: `tankctl-<id>.local`; service `_tankctl._tcp` port 80; TXT: `id=<id>`, `fw=<version>`, `schema=1`, `api=1`, `enrolled=0|1`.
- The hub also supports static addresses (`address` field) when mDNS is blocked.

### Address report (device → hub)

The hub runs where mDNS does not reach, so **the device reports its own address**: after WiFi connects, whenever its IP changes, and then every 5 minutes (a missed report heals itself).

```
POST {hub}/api/v1/announce
Authorization: Bearer <device token>
{ "id": "tank1", "ip": "192.168.2.55", "port": 80 }        // port optional, default 80
→ 200 { "address": "http://192.168.2.55", "changed": true }
```

- The token is the one the hub already holds for this tank. An unknown tank and a wrong token both answer `401`; more than 20 failures a minute from one source answer `429`.
- `ip` must be a private IPv4 address (not loopback or link-local), else `422`: the hub sends the token to whatever address is stored.
- On a change the hub reconnects, records an `address_changed` event and tells open web pages.
- **Firmware must use HTTPS and verify the hub's certificate** for this call, or the token can be read in transit.

## 2. Endpoint summary

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/v1/info` | none | Identity: id, mac, fw version, schema, capabilities, enrolled flag, boot_id |
| GET | `/api/v1/state` | token | Full current state (§4) |
| GET | `/api/v1/config` | token | Applied config (canonical JSON) + `hash` |
| PUT | `/api/v1/config` | token | Validate + apply a full config document (revisioned) |
| POST | `/api/v1/relays/{name}/override` | token | Start/replace an override `{state, ttl_s}` |
| DELETE | `/api/v1/relays/{name}/override` | token | Cancel override |
| POST | `/api/v1/relays/{name}/rearm` | token | Clear a cutoff latch |
| GET | `/api/v1/history` | token | Ring buffer samples (`since`, `until`, `max`) |
| GET | `/api/v1/events` | token | Event ring (`boot_id`, `since_seq`, `max`) |
| POST | `/api/v1/time` | token | Set UTC time (recovers `time_unknown`) `{utc}` |
| POST | `/api/v1/reboot` | token | Reboot (after 500 ms, response first) |
| POST | `/api/v1/ota` | token | Start OTA `{url, size, sha256, sig, version}` |
| GET | `/api/v1/ota` | token | OTA status |
| POST | `/api/v1/token/rotate` | token | Issue a new device token (old one valid for 60 s) |
| POST | `/api/v1/wifi` | token | Update WiFi credentials (reconnect test; rollback on failure) |
| GET | `/api/v1/diag` | token | Heap/stack/reset reason/wifi stats/ntp/rtc diagnostics |
| GET | `/api/v1/diag/log` | token | Last 4 KB log ring (text) |
| GET | `/api/v1/diag/coredump` | token | Base64 crash dump if present |
| GET | `/metrics` | token or LAN setting | Prometheus text |
| WS | `/ws` | first-message token | Live stream (§6) |
| GET | `/` | none | Gzipped single-page mini-UI (static); the page asks for the token |

## 3. `GET /api/v1/info` (unauthenticated)

With `?nonce=` (16-64 characters) the reply also carries `proof` = hex HMAC-SHA256(device token, `"tankctl-proof:" + nonce`). The hub checks it before sending the token; once a board has proved itself, a reply without it is refused.

```json
{
  "id": "tank1",
  "mac": "24:6F:28:AA:BB:CC",
  "fw": "3.0.0",
  "build": "2026-12-14T09:00:00Z",
  "schema": 1,
  "api": 1,
  "capabilities": ["relays", "ds18b20", "tds", "ota", "history", "ws"],
  "enrolled": true,
  "boot_id": 2917462,
  "provisioning": false
}
```

No secrets, no WiFi SSID, no IP. Rate-limited (10 req/s).

## 4. `GET /api/v1/state`

```json
{
  "schema": 1,
  "boot_id": 2917462,
  "uptime_s": 86400,
  "fw": "3.0.0",
  "time": {
    "trusted": true,
    "source": "rtc",
    "utc": "2026-12-14T09:30:00Z",
    "local": "2026-12-14T15:00:00+05:30",
    "tz": "IST-5:30",
    "last_sntp_utc": "2026-12-14T08:00:03Z"
  },
  "config": { "rev": 12, "hash": "a1b2c3d4e5f60789", "valid": true },
  "relays": {
    "light": {
      "on": true, "reason": "schedule", "mode": "auto",
      "on_for_s": 5400, "ceiling_s": 23400, "ceiling_remaining_s": 18000,
      "latched": false,
      "override": null,
      "next_edge": { "utc": "2026-12-14T14:30:00Z", "to": "off" }
    },
    "pump": {
      "on": true, "reason": "default", "mode": "auto", "on_for_s": 86400,
      "ceiling_s": null, "ceiling_remaining_s": null, "latched": false,
      "override": { "state": "off", "ttl_s": 900, "remaining_s": 412, "source": "hub", "id": "ov_7f3a" },
      "next_edge": null
    }
  },
  "sensors": {
    "water_temp": { "value": 25.4, "valid": true, "age_s": 3, "unit": "C" },
    "tds":        { "value": 182, "valid": true, "age_s": 3, "unit": "ppm", "raw_mv": 912 }
  },
  "net": { "rssi": -58, "ip": "192.168.1.40", "ws_clients": 1, "wifi_disconnects": 2 },
  "health": {
    "free_heap": 142000, "min_free_heap": 118000, "reset_reason": "power_on",
    "boot_count": 17, "warnings": ["rtc_drift_large"]
  }
}
```

`reason` ∈ `schedule | default | override | manual_hold | fail_safe | cutoff_latched | config_invalid`. In the example above the `pump` shows `on:true` with an active override to `off`; the real device would report `on:false, reason:"override"`. (Sample is illustrative of field shape; the contract tests assert consistency between `on`, `reason`, and `override`.)

## 5. Config endpoints

### `GET /api/v1/config`
Returns the exact applied document plus `hash`:

```json
{ "config": { "...": "see 05" }, "rev": 12, "hash": "a1b2c3d4e5f60789", "applied_at": "2026-12-14T08:00:03Z" }
```

### `PUT /api/v1/config`
Body = full config document (see [05](05-contract-schemas.md) §2). Semantics:

| Condition | Response |
|-----------|----------|
| `rev` > current and valid | `200 {rev, hash, warnings[]}`; applied atomically (see 03 §9) |
| `rev` == current and canonical hash identical | `200` (idempotent no-op) |
| `rev` ≤ current and different | `409 stale_rev {current_rev, current_hash}` |
| Invalid | `422 validation_failed {errors:[{pointer, code, message}]}` |
| Too large | `413 payload_too_large` |
| More than 12 writes/hour | `429 config_rate_limited` |

The device **never** accepts partial updates (PATCH) — simplicity and canonical hashing.

## 6. Overrides and actions

`POST /api/v1/relays/{name}/override`

```json
{ "state": "off", "ttl_s": 900, "id": "ov_7f3a", "source": "hub" }
```

- `ttl_s` 1–86400; `id` optional (idempotency key: re-sending the same `id` is a no-op 200).
- Responses: `200 {override:{...}, relay:{...}}`; `404 unknown_relay`; `409 relay_latched` (cutoff latch; use `rearm` first or send `{"state":"on","ttl_s":…, "rearm":true}` which re-arms atomically as an explicit human action); `422`.
- Overrides are honored in `time_unknown` (03 §3).

`DELETE …/override` → `200 {cancelled: true|false}`.
`POST …/rearm` → `200 {rearmed:true}` or `409 not_latched`.

## 7. History and events

`GET /api/v1/history?since=<utc>&until=<utc>&max=500` →

```json
{ "boot_id": 2917462, "period_s": 60,
  "samples": [ { "t": "2026-12-14T09:00:00Z", "water_temp": 25.3, "tds": 181, "flags": 0 } ] }
```

`flags` bits: 1 = temp invalid, 2 = tds invalid, 4 = `rel` (timestamp is boot-relative, `t` is `T+<seconds>` string), 8 = gap.

`GET /api/v1/events?boot_id=<id>&since_seq=<n>&max=100`:

```json
{ "boot_id": 2917462, "next_seq": 148,
  "events": [ { "seq": 147, "t": "2026-12-14T09:10:00Z", "type": "relay_changed",
                "data": { "relay": "light", "on": true, "reason": "schedule" } } ] }
```

If the caller's `boot_id` differs, the device returns the *whole* ring with `reset: true` so the hub knows it restarted.

### Event types
`boot, config_applied, config_rejected, relay_changed, override_started, override_ended, cutoff_tripped, cutoff_rearmed, cutoff_disagreement, time_untrusted, time_trusted, time_corrected, rtc_drift_large, sensor_invalid, sensor_ok, wifi_connected, wifi_lost, ota_started, ota_applied, ota_failed, ota_rolled_back, heap_low, warning`.

## 8. WebSocket (`/ws`)

Handshake: standard WS upgrade; the first client text message must be `{"op":"auth","token":"…"}` within 3 s or the server closes with code 4401. Then server sends a full snapshot and streams deltas. Envelope:

```json
{ "v": 1, "type": "<type>", "ts": "2026-12-14T09:30:00Z", "boot_id": 2917462, "data": { } }
```

| `type` | When | `data` |
|--------|------|--------|
| `hello` | after auth | `{info, state}` (full state) |
| `relay` | any relay change (state, reason, override, latch) | `{name, on, reason, mode, latched, override, ceiling_remaining_s}` |
| `sample` | every 10 s | `{water_temp:{v,valid}, tds:{v,valid}, rssi}` |
| `event` | each event ring entry | event object (as above) |
| `config` | after apply | `{rev, hash}` |
| `ping` | every 15 s | `{}` (client replies `{"op":"pong"}` or protocol pong) |
| `bye` | before close | `{reason}` (e.g. `overloaded`, `reboot`, `ota`) |

Client → server ops: `auth`, `pong`, `sub` (optional filter `{types:[…]}` to reduce traffic), nothing else (mutations stay on REST so they are idempotent and auditable).

Flow control: per-client queue of 8; when full drop oldest `sample`; if a `relay`/`event` cannot be queued the client is closed with `bye{reason:"overloaded"}` and the hub resyncs. At most 4 clients; 5th gets HTTP `503` with `Retry-After: 5` on upgrade.

## 9. Error format

```json
{ "error": { "code": "stale_rev", "message": "config rev 11 is not newer than 12", "details": { "current_rev": 12 } } }
```

| HTTP | Codes |
|------|-------|
| 400 | `bad_json`, `bad_request` |
| 401 | `unauthorized` |
| 404 | `not_found`, `unknown_relay` |
| 409 | `stale_rev`, `relay_latched`, `not_latched`, `ota_in_progress` |
| 413 | `payload_too_large` |
| 422 | `validation_failed`, `pin_not_allowed`, `ceiling_exceeds_hard_limit` |
| 429 | `config_rate_limited`, `too_many_requests` |
| 503 | `overloaded` (heap or connection budget), `provisioning_mode` |

## 10. Authentication and tokens

- Device token: 32 random bytes, base64url (43 chars), generated on the device at first enrollment; stored in NVS `auth/token`.
- Comparison constant-time; failures rate-limited per source IP (5 failures/min → 429 for 60 s).
- `POST /token/rotate` returns a new token; the old token remains valid for 60 s to let the hub store the new one.
- Hub stores tokens in its DB (encrypted at rest with a key from env `TANKCTL_SECRET_KEY` — AES-GCM; see 08).
- Mini-UI at `/`: the page prompts for the token and keeps it in `sessionStorage` (not `localStorage`); links like `http://tank1.local/#token=…` are supported for convenience and cleared from the URL after load.
- No cookies on the device (no CSRF surface).
- CORS on the device: **disabled** (no `Access-Control-Allow-Origin`) — browsers talk to the hub, not to devices (D21). The mini-UI is same-origin.

## 11. Provisioning and enrollment (D18)

First boot (no WiFi creds) or 3 × consecutive WiFi failures for 90 s after boot, or long-press of the BOOT button (5 s), puts the device in **provisioning mode** while the control loop keeps running:

1. Device starts SoftAP `TankCtl-<last4 of MAC>` (WPA2 with a PIN printed in serial and on the sticker/label; PIN = 8 chars derived from MAC + random salt stored at first boot) on 192.168.4.1; a captive DNS answers all names.
2. Portal page (`GET /` in provisioning mode) lists scanned SSIDs; user enters WiFi SSID/password and the **enrollment code** (8 base32 chars) displayed by the hub's "Add tank" wizard (valid 30 min, single use).
3. Device joins the WiFi, discovers the hub (`_tankctl-hub._tcp` mDNS, or the `hub=` URL typed in the portal), and calls `POST {hub}/api/v1/enroll {code, id, mac, fw, token}` where `token` is a freshly generated device token. The hub validates the code, stores the token, replies `201 {tank_id, name}`.
4. Device sets `enrolled=1`, stops the SoftAP, persists WiFi creds. If enrollment fails (`410 expired`, `404`), the device keeps the WiFi creds but stays un-enrolled with `/info.enrolled=false`; the user can re-enter a new code via the portal at the device's LAN address (`/enroll` page, no auth while un-enrolled).
5. The hub then opens its connection to `tankctl-<id>.local`.

Factory reset: hold BOOT 15 s → erase `net`, `auth`, `cfg` (relays go to fail-safe via compiled defaults) and re-enter provisioning.

### Joining by hello (used instead of the enrollment code)

After the portal has given it WiFi and the hub URL, the device calls, over HTTPS with certificate check:

```
POST {hub}/api/v1/hello
{ "id": "tank2", "ip": "192.168.2.60", "port": 80, "token": "<device token, 16-128 chars>", "mac": "…", "fw": "3.0.0" }
→ 200 { "status": "pending" | "accepted" | "rejected" }
```

- The device generates `token` once (random, at least 32 characters) and keeps it in NVS; a factory reset makes a new one. `id` defaults to `tank-<last4 of MAC>`.
- While `pending`, repeat every 30 s; the request waits on the hub until a signed-in person accepts or rejects it. `accepted`: switch to `announce` (§1). `rejected`: repeat at most once an hour.
- No login is needed to ask, so the hub connects to nothing until a person accepts. At most 20 wait at once; `429` means back off.

### Sensors that are not fitted, and the feeder

- A sensor that is not in the config is **left out entirely**: no key in `state.sensors`, in `sample` frames or in history, and no error or event about it. The same build runs with both, one or no sensors.
- `feeder` is optional in the config: `{ "gpio": <relay pin list>, "angle": 1-180, "portions": 1-5 }`. The servo pin must not clash with a relay or sensor pin (reject the config). Without a `feeder`, the firmware does not drive any servo.
- `POST /api/v1/feeder` (token): sweep from rest to `angle` and back, `portions` times; `200 {"fed": true}` and event `fed{angle, portions}`. `404 no_feeder` when not configured. Ignore repeats within 10 s with `429`, so a repeated request cannot empty the hopper. The servo rests unpowered and never moves on boot.

### Feeder start position, and trying a pin

- `feeder.start` (optional, 0-179, default 0) is where the servo rests; a feed goes to `start`, swings to `start + angle` and back, `portions` times. Reject `start + angle > 180`.
- `POST /api/v1/test` (token) tries wiring **before** it is saved, answers at once and runs in the background:
  `{"type":"relay","gpio":26,"coil_active":"LOW","contact":"NO"}` drives the load off 1.5 s, on 3 s, off 1.5 s, then releases the pin;
  `{"type":"feeder","gpio":25,"start":0,"angle":90,"portions":1}` runs the servo once with those values.
  `409 pin_in_use` for a pin the applied config uses (the feeder's own pin is allowed for a feeder test), `429` while another test or feed runs.
- The hub refuses feeding, and feeder tests, while maintenance runs.

## 12. OTA API

`POST /api/v1/ota`:

```json
{ "version": "3.0.1", "url": "http://hub.local:8080/fw/3.0.1/tankctl-esp32.bin",
  "size": 1148928, "sha256": "…64 hex…", "sig": "…base64 ECDSA P-256 signature (r || s, 64 bytes) over the sha256…" }
```

- `202 {state:"downloading"}`; progress via `GET /ota` (`{state, bytes, total, error}`) and `ota_*` events.
- Device refuses if `size` > partition size, `version` not newer unless `force` (`force` requires an extra header `X-Force: 1` set only by the hub on explicit admin action), or another OTA runs (`409`).
- The device streams the download, hashes as it writes; at the end compares the sha256, verifies the ECDSA P-256 signature with the compiled public key (mbedTLS), then `esp_ota_set_boot_partition`, sends `bye{reason:"ota"}`, reboots.
- The hub serves images over plain HTTP on the LAN (signature, not transport, provides integrity/authenticity).
- Signing: release key held offline; CI signs. Public key rotation requires a transitional image carrying two keys (documented in 08).

## 13. Metrics (`GET /metrics`)

Prometheus text, cached 2 s:

```
tankctl_info{id="tank1",fw="3.0.0"} 1
tankctl_time_trusted 1
tankctl_uptime_seconds 86400
tankctl_boot_id 2917462
tankctl_config_rev 12
tankctl_temperature_celsius{sensor="water_temp"} 25.4
tankctl_sensor_valid{sensor="water_temp"} 1
tankctl_tds_ppm{sensor="tds"} 182
tankctl_relay_on{relay="light"} 1
tankctl_relay_on_seconds{relay="light"} 5400
tankctl_relay_latched{relay="light"} 0
tankctl_wifi_rssi_dbm -58
tankctl_free_heap_bytes 142000
tankctl_min_free_heap_bytes 118000
tankctl_ws_clients 1
tankctl_reboots_total 17
```

Auth: bearer token by default; `metrics_open` config flag allows unauthenticated scrape on trusted LANs.

## 14. Rate and size limits (summary)

| Item | Limit |
|------|-------|
| Sockets (HTTP + WS combined) | 7 open (lwIP 10 − 3 internal), 4 backlog. **Spike S1 finding:** 3 WS + 6 concurrent keep-alive HTTP clients thrashed (LRU purge evicted WS sockets, 217 reconnects/3 min). Fixed by `Connection: close` on all REST responses; budget is WS ≤ 4 persistent + ≥ 3 short-lived HTTP slots |
| WS clients | 4 |
| Request body | 6 KB (`PUT /config`), 512 B elsewhere, 2 KB for `/wifi` |
| Config writes | 12 / hour |
| Auth failures | 5 / min / IP |
| `/info` | 10 req/s |
| History response | ≤ 500 samples per request |
| Events response | ≤ 100 per request |

## 15. Versioning and compatibility

- `api: 1` in `/info`; breaking changes bump to `/api/v2` (device can serve both during a transition).
- Additive changes (new fields, new event types) are **non-breaking**; clients must ignore unknown fields/types.
- `schema` (config schema version) increments only when a config field is added in a way older firmware would reject; hub checks `capabilities` and `schema` before pushing and downgrades by omitting fields the device doesn't support (06 §8.4).
