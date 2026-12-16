# TankCtl

A self-hosted controller for water tanks: pump, light, other relays, sensors and a fish feeder.

The board runs its own timers and safety limits, so the tank keeps working when the network or server is down. A small hub collects what the boards report, sends notifications and serves the web app.

```mermaid
flowchart LR
    Web["web/ (React)"] -->|HTTP + live socket| Hub["hub/ (FastAPI + SQLite)"]
    Hub -->|HTTP + WebSocket| Board["firmware-v2/ (ESP32)"]
    Board --> IO["relays, feeder, sensors"]
```

| Folder | What it holds |
|---|---|
| `firmware-v2/core` | Timers, manual switches, auto-off and clock rules (C++), and a simulator built on them |
| `firmware-v2/tankctl` | The ESP32 application |
| `hub` | Tank connections, alerts, notifications, feeding, firmware updates |
| `web` | The web app |
| `contract` | Settings schema and fixtures that the hub and the board are checked against |
| `deploy` | Container image and Kubernetes manifests |
| `docs/architecture-v2` | Design |

## Run it locally

No hardware needed: two simulated tanks run the real device logic.

```powershell
pip install -r hub/requirements.txt ziglang
```
```powershell
pwsh firmware-v2/core/run_tests.ps1
```
```powershell
python hub/dev.py
```
```powershell
cd web; npm install; npm run dev
```

The dev password is `DEV_PASSWORD` in `hub/dev.py`. It is for localhost only.

## Tests

```powershell
python -m unittest discover -s hub/tests
```
```powershell
python contract/check.py
```
```powershell
cd web; npm test; npm run build
```
```powershell
pwsh firmware-v2/tankctl/run_tests.ps1
```

## Flash a board

See `firmware-v2/tankctl/README.md`, then:

```powershell
pwsh firmware-v2/tankctl/build.ps1 -Version 3.0.2 -Port COM5
```

## Deploy the hub

The build command is at the top of `deploy/hub.Dockerfile`. Kubernetes manifests are in `deploy/k8s/hub`; apply them with `kubectl apply -k deploy/k8s/hub`. The first start needs `TANKCTL_ADMIN_PASSWORD`.

## The old system

The MQTT and Postgres backend (v1) has been removed. It is in git history. `firmware/` and `tankctl-web/` are its board firmware and web app and no longer have a server to talk to.
