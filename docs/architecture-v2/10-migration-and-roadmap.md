# 10 — Migration, Parity, Roadmap, Risks

## 1. v1 → v2 component mapping

| v1 component | v2 fate |
|--------------|---------|
| FastAPI routes (`src/api/routes/*`) | Rewritten as hub routers (06 §10); many collapse (commands, shadow, relay-config) |
| `ShadowService`, `command` domain, reconciler job | **Deleted.** Replaced by config revs + overrides (D4) |
| MQTT broker, handlers, mosquitto provisioning, docker.sock | **Deleted** (optional HA bridge only) |
| `event_publisher`/`event_store`/`websocket_manager` | Tiny in-proc bus + `device_events`/`hub_events` + browser WS |
| `AlertService` | `alerts/` engine with explicit state machine |
| APScheduler jobs | asyncio periodic jobs (06 §12) |
| Postgres + TimescaleDB | SQLite (WAL) |
| FCM push | ntfy / webhook |
| Water schedule service + reminders | `water/` module; same semantics, completions as records |
| Firmware v2.0.0 (`firmware/esp32`) | Core logic extracted and re-tested (03); shell rewritten; fail-safe semantics preserved and made explicit |
| Web SPA (`tankctl-web`) | ~60 % reused; data layer swapped, new pages (07) |
| Firmware generator in UI | Removed (SoftAP provisioning) |
| Simulator (`tools/`) | Replaced by native-core simulator (09 §2) |

Estimated code discard: ~64 % of backend + firmware shell; reusable: schedule/ceiling logic (re-expressed in core), water module rules, UI components, domain concepts.

## 2. Feature parity matrix

| v1 feature | v2 location | Notes |
|------------|-------------|-------|
| Register device, id | Add-tank wizard + enrollment | No broker creds; per-device token |
| Per-device MQTT credentials/ACL | Per-device bearer token | |
| Relay config (pin, kind, wiring) | Config `relays[]` + presets | v1 `/relay-presets`, `relay_type` finally owned by hub |
| Light/pump control (desired state) | Override / hold | TTL mandatory |
| Command history | Audit log + device events | |
| Light schedule | Per-relay schedule windows on device | Multi-window, any relay |
| Water-change schedules (weekly/custom/interval) + reminders | Water module | |
| Water tests (ph/ammonia/nitrite/nitrate/tds) + bands | Water module | |
| Telemetry temp/TDS | `samples` + rollups + backfill | `pressure` reserved |
| Thresholds/alerts (temp range) | Alert rules | |
| Device offline alerts / LWT | WS presence + offline rule | |
| Events + dismissals + warning acks | `device_events`/`hub_events`/`dismissals`/`warning_acks` | |
| Live WebSocket | Hub `/ws` | |
| Push tokens / FCM | `notify_targets` (ntfy) | Change of client app (ntfy) |
| Fail-safe contract (fail_safe_default, cutoff ceiling) | Config `fail_safe`, `ceiling_s`, hard limits | Now enforced by independent task |
| `time_unknown` handling | Time model 03 §4 | Overrides now allowed |
| Firmware releases/deployments | Fleet + signed OTA rollouts | v1 stub → real |
| Grafana provisioning | Optional via `/metrics` | |
| UNO R4 support | Dropped | ESP32 only |
| Device simulator | Native simulator | |

## 3. Data migration (v1 → v2 hub)

One-off script `tools/migrate_v1.py` reads Postgres, writes SQLite:

| v1 table | v2 target | Notes |
|----------|-----------|-------|
| `devices` | `tanks` | name/location/icon/description; tokens generated at enrollment; `alert_overrides` from thresholds |
| `device_relay_config` | initial `config_revs` rev 1 (`author=migration`) | pins re-mapped off strapping pin 12 → 27 with warning; `contact`/`fail_safe` derived from v1 `fail_safe_default` |
| `light_schedules` | relay schedule window on `light` | `ceiling_s` = existing derived ceiling |
| `telemetry` | `samples_5m`, `samples_1h` (rolled up) + last 7 d raw | temperature `0` treated as invalid |
| `events` | `device_events`/`hub_events` (type-mapped) | |
| `water_schedules`, `water tests` | same tables | completed flag → `water_changes` row |
| `warning_acknowledgements`, dismissals | `warning_acks`, `dismissals` | |
| `device_push_tokens` | dropped | users subscribe to ntfy |
| `firmware_*` | dropped / re-upload | |

Idempotent, dry-run mode, report of unmapped rows.

## 4. Cut-over strategy (strangler, tank by tank, D22)

1. Stand up v2 hub next to v1 stack (different port); no shared resources.
2. Build/flash v2 firmware on a **spare** ESP32 first (bench tank), validate with HIL list.
3. Migrate one real tank: stop v1 alerts for it, flash v2 firmware over USB (first time; later OTA), enroll, apply migrated config, verify 48 h.
4. Repeat per tank. v1 and v2 can run concurrently since they share nothing.
5. After the last tank + 2 weeks: archive v1 (tag `v1-final`), remove broker, Postgres, FCM config, Docker socket mount.
6. Rotate the WiFi password that leaked in git history (see memory note) before/with step 3 since devices need re-provisioning anyway.

Hardware changes at cut-over: move relay from GPIO 12 → 27 (rewire), re-evaluate NO/NC per kind (02 §3), add DS3231 battery check, add backstop thermostat for heater.

## 5. Phased roadmap and estimates

Estimates in developer-days, one dev, ±40 %.

| Phase | Deliverables | Days |
|-------|--------------|------|
| 0 | **Spike S1** (device HTTP/WS under load, 72 h) + schema draft + decision gate | 5 |
| 1 | JSON Schema contract + codegen + fixtures | 4 |
| 2 | C++ core: config, schedule, arbitration, override, ceiling, time trust + native tests, fuzz | 14 |
| 3 | Device shell: GPIO/boot, cutoff task, RTC, NVS A/B, sensors, rings, WiFi/mDNS/SNTP | 12 |
| 4 | Device API: REST, WS, metrics, auth, provisioning/SoftAP, mini-UI | 10 |
| 5 | Native simulator + contract tests | 5 |
| 6 | Hub core: DB/migrations, registry, connection manager, sync, ingest | 12 |
| 7 | Hub: history/rollups/retention, config mgmt/drift/templates | 8 |
| 8 | Hub: alerts + ntfy/webhook, events/ack/dismiss | 6 |
| 9 | Hub: water module | 4 |
| 10 | SPA adaptation + new pages | 12 |
| 11 | OTA: device flow, signing, hub image store, rollouts | 8 |
| 12 | Security/deploy/observability, backups, docs, CI | 6 |
| 13 | HIL, soak, migration script, cut-over of tanks | 8 |
| — | **Total** | **≈ 114** (range 70–140; earlier estimate ≈100) |

Critical path: 0 → 1 → 2 → 3 → 4 → 6; phases 7–10 parallelisable only with a second developer.

### Milestones
- **M1** (≈ day 35): one ESP32 runs the core on the bench, controllable by curl, simulator green.
- **M2** (≈ day 65): hub shows live tanks, history, config push, overrides — usable end to end.
- **M3** (≈ day 90): alerts, water, OTA, parity complete.
- **M4** (≈ day 114): migrated tanks, v1 retired.

### No-regret alternative path
If full v2 is not funded: fix v1 top issues (KB 10, ~12 days), extract + unit-test the C++ core from the current firmware (~9 days), run spike S1, then decide. All of that work is reused by v2.

## 6. Rollback plan
- Each migrated tank keeps its v1 firmware binary + MQTT credentials archived; re-flash over USB and re-register in v1 (v1 stack kept up until final retirement).
- Hub DB backups daily; config revs allow per-tank revert.
- Rolling back a hub release: restore pre-migration backup (08 §3.4) and previous image tag.

## 7. Risks

| # | Risk | L | I | Mitigation |
|---|------|---|---|------------|
| R1 | esp_http_server/WS unstable under load or fragments heap | M | H | Spike S1; transport interface; connection cap; shedding; fallback to outbound WS/MQTT |
| R2 | Control jitter from WiFi/flash writes | M | M | Core on separate core/priority; NVS writes in low-prio task; measure with logic analyser |
| R3 | Scope creep (thermostat, web push, TLS) | H | M | Reserved schema slots only; explicit non-goals |
| R4 | Single-dev bus factor / 114 days | H | M | Phase gates, M1 usable early, v1 stays running |
| R5 | Loss of broker ecosystem (HA) | L | L | Optional MQTT/HA bridge (~3 days) |
| R6 | Plaintext LAN tokens | M | M | VLAN, rotation; TLS roadmap |
| R7 | OTA bricking | L | H | Dual partitions, signed images, rollback, canary rollouts |
| R8 | Hub SQLite write contention | L | L | Single writer queue, batching |
| R9 | mDNS unreliable on some networks/Docker | H | L | Static `address` fallback |
| R10 | DS3231 module battery charging circuit hazard | M | M | Install checklist; document |
| R11 | Config schema churn after devices deployed | M | M | Versioning rules (05 §7), compat gate |
| R12 | Reboot-based ceiling evasion by buggy loop | L | M | `boot_loop` alert; boot counter; documented limitation |

## 8. Open questions (decide before Phase 2/4)

| # | Question | Default if undecided |
|---|----------|----------------------|
| Q1 | Hub language: Python (reuse) vs Go (single binary)? | Python |
| Q2 | Keep an MQTT bridge in v1 of v2? | Defer; add if HA wanted |
| Q3 | Device TLS in first release? | No (VLAN) |
| Q4 | Persist RAM history ring across reboots (flash writes) vs RTC_NOINIT only? | RTC_NOINIT (soft resets only) |
| Q5 | Allow offline config queueing in UI? | Yes (pending intent) |
| Q6 | How is the mini-UI updated: bundled in OTA image (rewrites `ui` partition) vs separate endpoint? | Bundled in OTA; two-step write after app validated |
| Q7 | Thermostat (heater control) in v1 of v2? | No; hardware thermostat required |
| Q8 | Multi-user / roles? | No |
| Q9 | Web Push in addition to ntfy? | No |
| Q10 | Pressure sensor support? | Reserved only |

## 9. Definition of done for v2 1.0
All acceptance criteria (09 §8) met; docs updated (README, CLAUDE.md, KB superseded note pointing here); v1 code removed from default branch; migration script retained under `tools/legacy/`.
