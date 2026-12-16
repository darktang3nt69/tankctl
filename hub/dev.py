"""Local dev stack: two simulated tanks (real C++ core, real-time clock) on :8081 and :8082, one unreachable one and the hub on :8080.
usage: python hub/dev.py        then: cd web && npm run dev   (or `npm run build` and open http://127.0.0.1:8080)
Throwaway credentials for localhost only: sign in with DEV_PASSWORD."""
import pathlib, sys, threading, time
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "hub"), str(ROOT / "firmware-v2" / "core" / "sim")]
import httpx, uvicorn
from device_sim import create_app as create_sim
from app.main import create_app

DEV_PASSWORD, DEV_DEVICE_TOKEN = "tankctl-dev-only", "sim-token"
CONFIG = {"schema": 1, "rev": 1, "device": {"id": "tank1", "tz": "IST-5:30"},
          "relays": [{"name": "light", "kind": "light", "gpio": 26, "coil_active": "LOW", "contact": "NO", "default_state": "off", "fail_safe": "off",
                      "ceiling_s": 57600, "mode": "auto", "schedule": {"windows": [{"on": "09:00", "off": "21:00", "days": 127}]}},
                     {"name": "pump", "kind": "pump", "gpio": 27, "coil_active": "LOW", "contact": "NC", "default_state": "on", "fail_safe": "on",
                      "ceiling_s": None, "mode": "auto", "schedule": None}],
          "sensors": [{"id": "water_temp", "kind": "ds18b20", "gpio": 23}], "feeder": {"gpio": 25, "angle": 60, "portions": 1}}

def serve(app, port):
    s = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=s.run, daemon=True).start()
    while not s.started: time.sleep(0.05)

if __name__ == "__main__":
    serve(create_sim(token=DEV_DEVICE_TOKEN, device_id="tank1", autorun=True), 8081)
    serve(create_app(":memory:", admin_password=DEV_PASSWORD, static_dir=str(ROOT / "web" / "dist")), 8080)
    serve(create_sim(token=DEV_DEVICE_TOKEN, device_id="tank2", autorun=True), 8082)
    reef = {**CONFIG, "device": {**CONFIG["device"], "id": "tank2"}, "sensors": []}           # a second tank, without a probe
    for port, doc in ((8081, CONFIG), (8082, reef)):
        httpx.put(f"http://127.0.0.1:{port}/api/v1/config", json=doc, headers={"Authorization": f"Bearer {DEV_DEVICE_TOKEN}"}).raise_for_status()
    with httpx.Client(base_url="http://127.0.0.1:8080/api/v1") as c:
        csrf = c.post("/auth/login", json={"name": "admin", "password": DEV_PASSWORD}).json()["csrf"]
        c.post("/tanks", json={"id": "tank1", "name": "Living room", "address": "http://127.0.0.1:8081", "token": DEV_DEVICE_TOKEN}, headers={"X-TankCtl-CSRF": csrf}).raise_for_status()
        c.post("/tanks", json={"id": "tank2", "name": "Reef", "address": "http://127.0.0.1:8082", "token": DEV_DEVICE_TOKEN}, headers={"X-TankCtl-CSRF": csrf}).raise_for_status()
        c.post("/tanks", json={"id": "tank3", "name": "Quarantine", "address": "http://127.0.0.1:8099", "token": DEV_DEVICE_TOKEN}, headers={"X-TankCtl-CSRF": csrf}).raise_for_status()   # nothing listens: shows an unreachable tank
        time.sleep(1)
        for i in ("tank1", "tank2"): c.post(f"/tanks/{i}/config/adopt", headers={"X-TankCtl-CSRF": csrf})   # device already has a config: make it the intent
    print("hub http://127.0.0.1:8080  sim http://127.0.0.1:8081  (Ctrl+C to stop)", flush=True)
    while True: time.sleep(3600)
