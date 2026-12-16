# 08 — Security, Deployment, Observability

## 1. Threat model (home LAN, single user)

| Asset | Threat | Mitigation |
|-------|--------|------------|
| Livestock | Malicious/buggy config or override | Device clamps to compiled hard limits; ceilings independent task; overrides TTL; hub never trusted for safety |
| Device API | LAN attacker with token theft | 256-bit bearer, constant-time compare, rate-limit auth failures, no CORS, token rotation; put IoT on its own VLAN/SSID |
| Device firmware | Malicious OTA | ECDSA P-256 signature verification on device with compiled public key; hub verifies too; anti-rollback via monotonically increasing `fw_build` number (device rejects lower unless `X-Force`) |
| Hub | Credential stuffing | argon2id, 5/min/IP login limit, session cookies HttpOnly/SameSite, CSRF header, optional reverse proxy SSO |
| Hub secrets at rest | DB file theft | Tokens + notify targets AES-GCM with `TANKCTL_SECRET_KEY` from env/secret file (not in DB or backup) |
| Notifications | Leak of tank data via ntfy.sh | Use a long random topic or self-host ntfy; payload contains no tokens |
| Enrollment | Rogue device or code sniffing | Single-use 8-char code, 30 min TTL, attempts rate limited (5), hub only accepts `POST /enroll` with valid code |
| Plaintext LAN | Sniffing tokens | Accepted risk in v1; mitigation: IoT VLAN, WPA2/3; hardening path: TLS on device (esp_https_server with self-signed + pinned fingerprint stored in hub) listed in roadmap |
| Physical access | Flash read, serial | Out of scope; hardening: flash encryption + secure boot v2 |
| Supply chain | Compromised dependency | Pinned versions, lockfiles, `pip-audit`/`npm audit` in CI, PlatformIO `lib_deps` pinned by hash/version |

Explicit non-claims: not safe to expose directly to the internet. Remote access = VPN (WireGuard/Tailscale) or authenticating reverse proxy.

## 2. Secrets inventory

| Secret | Where | Rotation |
|--------|-------|----------|
| Device bearer token | Device NVS `auth`; hub DB (encrypted) | `POST /token/rotate` via hub UI; automatic on suspected compromise |
| Hub admin password | argon2id hash in `settings` | UI |
| `TANKCTL_SECRET_KEY` | Env / Docker secret | Manual with re-encrypt tool (`tankctl-admin rekey`) |
| WiFi credentials | Device NVS `net` | Provisioning portal or `POST /wifi` |
| Release signing private key | Offline (hardware token/air-gapped) | Key ceremony; public key compiled into firmware + hub env |
| ntfy tokens/webhook secrets | Hub DB encrypted | UI |
| Enrollment codes | Hub DB, short-lived | Auto-expire |

No secrets in git, in firmware source, in served JS, in logs, or in `/state`. v1's baked-in WiFi/MQTT credentials issue disappears (also see memory note about leaked WiFi credentials in history — rotate that WiFi password regardless).

## 3. Deployment

### 3.1 Compose (single host) — for Kubernetes see [11](11-kubernetes.md)

```yaml
services:
  hub:
    image: ghcr.io/<owner>/tankctl-hub:${TAG:-latest}
    restart: unless-stopped
    ports: ["8080:8080"]
    environment:
      TANKCTL_DATA_DIR: /data
      TANKCTL_TZ: Asia/Kolkata
      TANKCTL_HUB_URL: http://tankctl.local:8080
    secrets: [tankctl_secret_key]
    volumes: [ "./data:/data" ]
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request;urllib.request.urlopen('http://localhost:8080/healthz')"]
      interval: 30s
    network_mode: host      # needed for mDNS discovery; alternative: macvlan or manual `address` per tank
  # optional
  grafana:    { image: grafana/grafana, profiles: ["observability"] }
  prometheus: { image: prom/prometheus, profiles: ["observability"] }
  ntfy:       { image: binwiederhier/ntfy, profiles: ["ntfy"], command: serve }
secrets:
  tankctl_secret_key: { file: ./secrets/secret_key }
```

mDNS caveat: Docker bridge networking blocks multicast. Options: `network_mode: host` (Linux), run mDNS reflector (avahi) on the host, or set a static `address` per tank (works everywhere including Docker Desktop on Windows). The registry stores both; resolution order = `address` → mDNS.

### 3.2 Container image
Multi-stage: build SPA (node) → python slim + app + static assets; non-root user; read-only root FS except `/data`; `HEALTHCHECK`; image < 150 MB. Single worker (SQLite single-writer + in-memory runtime state); documented that horizontal scaling is a non-goal.

### 3.3 First run
1. `docker compose up -d`; hub generates DB, requires admin password via env or first-visit setup screen (only until set).
2. Add tank wizard → provisions device (04 §11).
3. Optional: set ntfy topic; send test.

### 3.4 Upgrades
- Hub: pull image → restart; migrations auto-apply after automatic pre-migration backup (`hub-premigrate-<ver>.db`).
- Device: OTA via fleet page; the hub refuses to push configs with schema newer than device supports.
- Version matrix documented: hub N supports devices fw N, N−1 (contract rules 05 §7).

### 3.5 Backup and restore
- Daily online backup (SQLite backup API) retained 14 days; weekly copy to `/data/backups/weekly`; user mounts/syncs off-host.
- Restore: stop hub, replace `hub.db`, start; devices resync (config drift surfaced if intent older than device).
- Disaster: DB lost entirely → "adopt" flow: for each device, hub pulls `/config` and creates rev 1 with author `adopt`. History before loss is gone (device ring only has 24 h).
- Test restore quarterly (documented checklist).

### 3.6 Networking
- Ports: hub 8080 (or 443 behind proxy); device 80 (HTTP) + mDNS 5353/udp.
- Recommended: IoT SSID/VLAN for tanks; firewall rule allow hub→tanks:80, tanks→hub:8080 (enroll/OTA download); block tanks→internet.
- Reverse proxy sample (Caddy) included for HTTPS + basic IP allow-list.

## 4. Observability

### 4.1 Logging
- Hub: structured JSON logs (`ts, level, logger, tank_id, req_id, msg`), stdout; levels via env. Request logging excludes bodies; tokens redacted.
- Device: serial text logs + 4 KB ring via `/diag/log`; log levels compile-time; no secrets.
- Correlation: hub passes `X-Request-Id` to devices; device echoes it into audit events where cheap.

### 4.2 Metrics
- Hub `/metrics` (Prometheus): `tankctl_hub_tank_up{tank}`, `tankctl_hub_ws_reconnects_total`, `tankctl_hub_db_write_queue`, `tankctl_hub_rollup_lag_seconds`, `tankctl_hub_alert_eval_seconds`, `tankctl_hub_notify_failures_total`, `tankctl_hub_job_failures_total{job}`, `tankctl_hub_db_bytes`, plus per-tank latest values.
- Device `/metrics` as in 04 §13.
- Ready-made Grafana dashboard JSON checked in at `ops/grafana/tankctl.json` (temp, TDS, relay on-time, heap, RSSI, reboots, drift).

### 4.3 Health and SLOs (personal-scale)
| SLI | Target |
|-----|--------|
| Tank detected offline within | 45 s |
| Alert notification latency (condition→phone) | < 60 s |
| Hub availability | best effort; tanks unaffected |
| Data completeness (device-up hours with samples) | ≥ 99 % thanks to backfill |

### 4.4 Diagnostics bundle
Hub "Download diagnostics" per tank: `/state`, `/config`, `/diag`, `/diag/log`, last 100 events, coredump if any, hub connection log — zipped, secrets removed.

### 4.5 Alerts about the alerting system
- `hub_disk_low`, `hub_db_error`, `notify_failed` (shown in UI; if ntfy itself fails repeatedly the UI banner is the fallback).
- Dead-man switch: optional healthchecks.io-style ping URL called every 5 min so an external service alerts if the hub dies silently.

## 5. Supply chain and CI
- Python: `uv`/pip-tools lock, `ruff`, `mypy` (strict on `services/` + `alerts/`), `pytest`.
- Web: `pnpm` lockfile, `tsc --noEmit`, `eslint`, `vitest`, Playwright smoke.
- Firmware: PlatformIO envs `native` (unit tests), `esp32` (build), size gate, `clang-tidy`, `cppcheck`; reproducible build flags; release job signs image and publishes `.bin` + `.sig` + `sha256`.
- Contract check (05) blocks drift between schema and generated code.
- Dependabot/renovate weekly; security advisories gated.
