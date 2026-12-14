# 07 — API Reference

Base: `http://<host>:8000`. FastAPI auto-docs at `/docs` (Swagger) and `/redoc` when running. **No authentication, CORS `*`.** Request/response models: `src/api/schemas.py`. Errors: most routes catch `Exception` and return `500` via `raise_500` (including validation `ValueError`s from services — so many client errors surface as 500 rather than 4xx; some routes map not-found to 404 explicitly).

## Health
| Method | Path | Notes |
|--------|------|-------|
| GET | `/health`, `/` | `HealthResponse`; used by docker healthcheck |

## Devices (`/devices`)
| Method | Path | Notes |
|--------|------|-------|
| GET | `/devices` | List (`{devices:[...]}`) |
| POST | `/devices` | Register `{device_id}` → 201 `DeviceRegisterResponse` incl. **one-time** `device_secret` and MQTT password |
| GET | `/devices/{id}` | Summary |
| PATCH | `/devices/{id}` | `DevicePatchRequest` (thresholds etc.) |
| PUT | `/devices/{id}/metadata` | name, location, icon_type, description |
| GET | `/devices/{id}/detail` | Aggregate: device + shadow + schedule + relays + latest telemetry |
| DELETE | `/devices/{id}` | Cascade summary (see [03](03-backend-modules.md) for what is **not** cleaned) |
| GET | `/devices/{id}/shadow` | `{desired, reported, version, synchronized}` |
| PUT | `/devices/{id}/shadow` | Body `{"desired": {"light":"on", ...}}` (`Dict[str,str]`); sets desired, reconciler delivers |
| POST/GET/DELETE | `/devices/{id}/schedule` | Light schedule `{on_time,off_time,enabled}`; POST 201 and upserts; registers cron jobs; recomputes ceiling |
| GET | `/devices/warnings/acks` | All acknowledged `(device, code)` pairs |
| POST | `/devices/{id}/warnings/{warning_code}/ack` | Acknowledge a device warning → 204 |
| GET/POST | `/devices/{id}/water-schedules` | List / create |
| PUT/DELETE | `/devices/{id}/water-schedules/{schedule_id}` | Update (incl. water test values, notify prefs, `completed`) / delete |

## Commands (`/devices`)
| Method | Path | Notes |
|--------|------|-------|
| POST | `/devices/{id}/commands` | `{command, value?}` → 202 `CommandResponse` |
| GET | `/devices/{id}/commands` | History `{commands:[...]}` newest first |
| POST | `/devices/{id}/light` | `{state:"on\|off"}` → `set_light` |
| POST | `/devices/{id}/pump` | `{state}` → `set_pump` |
| POST | `/devices/{id}/reboot` | `reboot_device` |
| POST | `/devices/{id}/request-status` | `request_status` (not handled by ESP32 firmware) |

202 = accepted for delivery, **not** executed. Poll command history or listen on WS for `command_executed`.

## Relay config (`/devices/{id}/relays`)
| Method | Path | Notes |
|--------|------|-------|
| GET | `/relays` | `DeviceRelayConfigResponse` (map by relay name) |
| POST | `/relays` | `RelayConfigRequest`: `relay_name, gpio_pin, active_level, default_state, fail_safe_default` (required), `cutoff_ceiling_seconds` (key required, nullable) → 201 |
| PATCH | `/relays/{name}` | Partial update |
| DELETE | `/relays/{name}` | 204 |
| POST | `/relays/push-config` | Publish retained config to `tankctl/{id}/config`; 202 |

## Telemetry (`/devices`)
| Method | Path | Notes |
|--------|------|-------|
| GET | `/{id}/telemetry` | Query: `limit` (default 100), `hours` (rolling window), `start`/`end` ISO-8601 (`start` wins over `hours`; `end` defaults to now). Uses the Timescale session |
| GET | `/{id}/telemetry/{metric}` | `temperature \| tds \| pressure` |
| GET | `/{id}/telemetry/hourly/summary` | Hourly aggregates |

## Events (`/events`)
| Method | Path | Notes |
|--------|------|-------|
| GET | `/events` | Query: `event_type`, `device_id`, `limit` (1–1000, default 100) |
| GET | `/events/devices/{id}` | Per-device log |
| GET | `/events/types` | Distinct event names |
| POST | `/events/dismissals` | Persist `attention_dismissed` `{device_id, issue_key, issue_type}`; 204 |

## Push tokens
| Method | Path |
|--------|------|
| POST/GET/DELETE | `/mobile/push-token` |

## WebSocket
`GET /ws` (upgrade). Server → client JSON events serialised from `Event` (`event`, `device_id`, `timestamp`, `metadata`). Client messages are read and discarded (keep-alive only). Broadcasts every domain event to every client (no per-device filtering, no auth). Queue bound 1000; when full, new events are **dropped** (logged `websocket_event_dropped`), so clients must tolerate gaps (the web app falls back to polling).

## Typical call sequences

Register and wire a tank
1. `POST /devices {"device_id":"tank1"}` → save MQTT password into `secrets.h`
2. (defaults auto-created: relays, schedule, shadow)
3. Flash device; it connects, heartbeats; UI flips to online.

Turn light on now
`POST /devices/tank1/light {"state":"on"}` → 202 → watch `command_sent` → `relay_state_changed` → `command_executed`.

Change schedule
`POST /devices/tank1/schedule {"on_time":"18:00","off_time":"23:00","enabled":true}` → backend applies current state to desired, recomputes light ceiling, pushes config.
