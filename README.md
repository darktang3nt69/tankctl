# TankCtl

A self-hosted controller for water tanks: pump, light, other relays, sensors and a fish feeder.

The board runs its own timers and safety limits, so the tank keeps working when the network or server is down. A small hub collects what the boards report, sends notifications and serves the web app.

```mermaid
flowchart LR
    Web["web/ (React)"] -->|HTTP + live socket| Hub["hub/ (FastAPI + SQLite)"]
    Hub -->|HTTP + WebSocket| Board["firmware-v2/ (ESP32)"]
    Board --> IO["relays, feeder, sensors"]
    Hub -->|ntfy, Discord, webhook| Phone["your phone"]
```

## What it does

- **Timers** for the light, pump and other relays, with several windows a day and chosen weekdays. A light set to Always on is not cut off.
- **Manual switches** that end by themselves and then hand control back to the timer.
- **Safety:** an auto-off limit per output, a safe position when the clock is not set, and the same rules with or without the hub.
- **Feeding** by button or at set times, pausing the pump while it happens. **Maintenance** mode pauses the pump and feeding.
- **Readings:** water temperature and TDS, if the sensors are fitted, with history.
- **Alerts** that say what happened, what it means and what to do.
- **Firmware updates** over the network, signed, with rollback if the new one does not start properly.

## What you need

- An ESP32, a relay module and, if wanted, a DS18B20 temperature probe, TDS probe, DS3231 clock and servo feeder.
- Somewhere to run the hub: a Kubernetes cluster (manifests included) or any machine that runs the container, served over HTTPS.

## Set up a tank

1. Deploy the hub and sign in (see below).
2. Wire the board and flash it over USB (see below).
3. Join the board's `TankCtl-XXXX` Wi-Fi from a phone, open `http://192.168.4.1/`, and enter your Wi-Fi and the hub's `https://` address.
4. Accept the new tank in the web app, then choose its pins and timers under **Schedule and pins**.

Test a power cut before you rely on it. Pins 2, 5 and 12 are read while the board starts, so a relay wired there can stop it booting; prefer another pin.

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

No hardware needed: two simulated tanks run the real device logic. Needs Python 3, Node 24 and PowerShell 7.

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

The MQTT and Postgres version (v1) has been removed, with its firmware, web app and documents. All of it is in git history.
