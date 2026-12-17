"""Hub vs a REAL simulated device (real C++ core) served over real HTTP/WS. Run: python -m unittest discover -s hub/tests"""
import copy, pathlib, socket, sys, threading, time, unittest
from datetime import datetime, timedelta, timezone
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "hub"), str(ROOT / "firmware-v2" / "core" / "sim")]
import httpx, uvicorn
from fastapi.testclient import TestClient
from device_sim import create_app as create_sim
from app.main import create_app

IST = timezone(timedelta(hours=5, minutes=30))
START = int(datetime(2026, 12, 16, 13, 59, tzinfo=IST).timestamp())
BASE = {"schema": 1, "rev": 1, "device": {"id": "tank1", "tz": "IST-5:30"},
        "relays": [
            {"name": "light", "kind": "light", "gpio": 26, "coil_active": "LOW", "contact": "NO", "default_state": "off",
             "fail_safe": "off", "ceiling_s": 23400, "mode": "auto", "schedule": {"windows": [{"on": "14:00", "off": "20:00", "days": 127}]}},
            {"name": "pump", "kind": "pump", "gpio": 27, "coil_active": "LOW", "contact": "NC", "default_state": "on",
             "fail_safe": "on", "ceiling_s": None, "mode": "auto", "schedule": None}],
        "sensors": [{"id": "water_temp", "kind": "ds18b20", "gpio": 23}]}
def doc(**ceil):
    d = copy.deepcopy(BASE); d["relays"][0].update(ceil); return d

def free_port():
    with socket.socket() as s: s.bind(("127.0.0.1", 0)); return s.getsockname()[1]

class SimServer:
    def __init__(self, port, app): self.port, self.app = port, app; self.url = f"http://127.0.0.1:{port}"; self.start()
    def start(self):
        self.srv = uvicorn.Server(uvicorn.Config(self.app, host="127.0.0.1", port=self.port, log_level="error"))
        self.th = threading.Thread(target=self.srv.run, daemon=True); self.th.start()
        while not self.srv.started: time.sleep(0.01)
    def stop(self): self.srv.should_exit = True; self.th.join(5)

def wait(fn, what, t=6.0):
    end = time.time() + t
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(0.03)
    raise AssertionError("timeout waiting for " + what)

class Hub(unittest.TestCase):
    def setUp(self, advance=0):
        self.sim = SimServer(free_port(), create_sim(token="tok", device_id="tank1", start_utc=START))
        self.sh = {"Authorization": "Bearer tok"}
        self.addCleanup(self.sim.stop)
        if advance: self.simpost("/sim/advance", {"seconds": advance})
        self.hub = TestClient(create_app(":memory:", backoff=(0.05, 0.1), offline_after_s=0.3)); self.hub.__enter__()
        self.addCleanup(self.hub.__exit__, None, None, None)
    def simpost(self, p, body): return httpx.post(self.sim.url + p, json=body, headers=self.sh)
    def simget(self, p): return httpx.get(self.sim.url + p, headers=self.sh).json()
    def add(self, id="tank1", token="tok"):
        r = self.hub.post("/api/v1/tanks", json={"id": id, "name": "T", "address": self.sim.url, "token": token}); self.assertEqual(r.status_code, 201)
    def status(self, id="tank1"): return self.hub.get(f"/api/v1/tanks/{id}").json()["status"]
    def online(self): self.add(); wait(lambda: self.status() == "online", "online")
    def put(self, d, id="tank1"): return self.hub.put(f"/api/v1/tanks/{id}/config", json={"doc": d, "note": "t"})
    def cfg(self): return self.hub.get("/api/v1/tanks/tank1/config").json()

    def test_the_clock_becoming_good_is_noticed_without_a_reconnect(self):
        self.online()
        c = self.hub.app.state.hub.conns["tank1"]
        wait(lambda: c.streaming, "live socket"); time.sleep(0.2)
        c.state["time"] = {"trusted": False}                        # what the hub holds when it connected before the first time sync
        self.hub.portal.call(c.on_frame, {"type": "event", "boot_id": 1, "data": {"seq": 999, "t": "2026-12-16T10:17:56Z", "type": "time_trusted", "data": {}}})
        self.assertTrue(c.state["time"]["trusted"])

    def test_a_long_backlog_is_fetched_in_full(self):
        from datetime import datetime, timezone
        dev = self.sim.app.state.device
        dev.history = [{"t": datetime.fromtimestamp(START - 1200 * 60 + i * 60, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "water_temp": 25.0, "tds": 180, "flags": 0} for i in range(1200)]
        self.online()
        st = self.hub.app.state.hub.store
        wait(lambda: st.q("SELECT COUNT(*) n FROM samples WHERE tank_id='tank1'")[0]["n"] >= 1200, "all samples")
    def test_a_new_tank_accepts_the_web_apps_first_settings(self):
        import json, pathlib
        doc = json.loads((pathlib.Path(__file__).resolve().parents[2] / "contract/fixtures/config.valid.starter.json").read_text())
        self.online(); r = self.put(doc)
        self.assertEqual((r.status_code, r.json()["state"]), (200, "applied"), r.text)
        self.assertEqual(sorted(self.simget("/api/v1/state")["relays"]), ["light", "pump"])
    def test_week_counts_feeds_on_time_and_outages(self):
        self.online()
        st = self.hub.app.state.hub.store
        st.q("DELETE FROM events")
        def at(ago): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))
        def ev(seq, type, ago, data): st.add_event("tank1", 1, seq, at(ago), type, data, "device")
        ev(1, "relay_changed", 8 * 86400, {"relay": "pump", "on": True})       # already running when the week starts
        ev(2, "relay_changed", 7 * 86400 - 3600, {"relay": "pump", "on": False})
        ev(3, "relay_changed", 7200, {"relay": "pump", "on": True}); ev(4, "relay_changed", 3600, {"relay": "pump", "on": False})
        ev(5, "fed", 100, {}); ev(6, "fed", 8 * 86400, {})
        ev(7, "alert_fired", 600, {"rule": "Tank offline", "subject": ""}); ev(8, "alert_resolved", 300, {"rule": "Tank offline", "subject": ""})
        w = self.hub.get("/api/v1/tanks/tank1/week").json()
        self.assertEqual(w["fed"], 1); self.assertLess(abs(w["on_s"]["pump"] - 7200), 5); self.assertLess(abs(w["offline_s"] - 300), 5)
    def test_tank_photo_is_stored_served_and_removed(self):
        self.online(); u = "/api/v1/tanks/tank1/photo"; jpg = b"\xff\xd8\xff\xe0" + b"0" * 50
        self.assertEqual(self.hub.get(u).status_code, 404)
        self.assertEqual(self.hub.put(u, content=b"<svg/>").status_code, 422)
        self.assertEqual(self.hub.put(u, content=b"\xff\xd8\xff" + b"0" * 700_000).status_code, 413)
        self.assertEqual(self.hub.put(u, content=jpg).status_code, 200)
        r = self.hub.get(u); self.assertEqual((r.content, r.headers["content-type"], r.headers["x-content-type-options"]), (jpg, "image/jpeg", "nosniff"))
        self.assertTrue(self.hub.get("/api/v1/tanks/tank1").json()["photo"])
        self.assertEqual(self.hub.delete(u).status_code, 200); self.assertIsNone(self.hub.get("/api/v1/tanks/tank1").json()["photo"])
    def test_uptime_says_when_it_was_read(self):
        self.online()
        st = self.hub.get("/api/v1/tanks/tank1/state").json()["state"]
        self.assertLess(abs(st["uptime_at"] - time.time()), 30)
    def test_events_from_before_the_tank_knew_the_time_are_not_dated_1970(self):
        st = self.hub.app.state.hub.store
        st.add_event("tank1", 7, 1, "1970-01-01T00:00:00Z", "boot", {}, "device")
        st.q("INSERT INTO events(tank_id,boot_id,seq,t,type,data,source) VALUES('tank1',6,1,'1970-01-01T00:00:04Z','wifi_connected','{}','device')")   # stored by an older hub
        st.add_event("tank1", 6, 2, "2030-01-01T00:00:00Z", "time_trusted", {}, "device")
        st.migrate()
        self.assertEqual([e for e in st.events("tank1") if e["t"] < "2025"], [])
        self.assertEqual({e["t"] for e in st.events("tank1", type="wifi_connected")}, {"2030-01-01T00:00:00Z"})
    def test_online_and_events(self):
        self.online()
        s = self.hub.get("/api/v1/tanks/tank1/state").json()
        self.assertEqual((s["status"], s["state"]["config"]["rev"]), ("online", 0))
        types = lambda: [e["type"] for e in self.hub.get("/api/v1/tanks/tank1/events").json()["events"]]
        self.assertIn("boot", types()); self.assertIn("device_online", types())

    def test_history_backfill(self):
        self.simpost("/sim/advance", {"seconds": 300}); self.online()
        pts = wait(lambda: (lambda p: p if len(p) >= 4 else None)(self.hub.get("/api/v1/tanks/tank1/history").json()["samples"]), "backfill")
        self.assertEqual(sorted(p["ts"] for p in pts), [p["ts"] for p in pts])
        self.assertEqual(len({p["ts"] // 60 for p in pts}), len(pts))

    def test_config_push_and_revs(self):
        self.online()
        r = self.put(doc()); self.assertEqual((r.status_code, r.json()["state"], r.json()["rev"]), (200, "applied", 1))
        st = self.simget("/api/v1/state")["config"]; c = self.cfg()
        self.assertEqual((st["rev"], c["intent"]["rev"], c["intent"]["hash"], c["drift"]), (1, 1, st["hash"], None))
        r = self.put(doc(ceiling_s=3600)); self.assertEqual((r.json()["rev"], r.json()["state"]), (2, "applied"))
        self.assertEqual(self.simget("/api/v1/state")["relays"]["light"]["ceiling_s"], 3600)
        self.assertEqual([x["rev"] for x in self.hub.get("/api/v1/tanks/tank1/config/revs").json()["revs"]], [2, 1])

    def test_config_rejected_keeps_last_good(self):
        self.online(); self.put(doc())
        bad = doc(); bad["relays"][1]["gpio"] = 26                              # schema-valid, device-semantic error
        r = self.put(bad); self.assertEqual((r.status_code, r.json()["state"]), (422, "rejected"))
        self.assertEqual(r.json()["errors"][0]["pointer"], "/relays/1/gpio")
        c = self.cfg(); self.assertEqual(c["intent"]["rev"], 1)
        self.assertEqual([(x["rev"], x["state"]) for x in self.hub.get("/api/v1/tanks/tank1/config/revs").json()["revs"]], [(2, "rejected"), (1, "applied")])
        worse = doc(); worse["relays"][0]["gpio"] = 6                          # hub-side schema rejection: no rev burned
        self.assertEqual(self.put(worse).status_code, 422); self.assertEqual(len(self.hub.get("/api/v1/tanks/tank1/config/revs").json()["revs"]), 2)

    def test_drift_device_ahead_adopt(self):
        self.online(); self.put(doc())
        ahead = doc(ceiling_s=1800); ahead["rev"] = 5
        self.assertEqual(httpx.put(self.sim.url + "/api/v1/config", json=ahead, headers=self.sh).status_code, 200)
        c = wait(lambda: (lambda c: c if c["drift"] == "device_ahead" else None)(self.cfg()), "drift")
        self.assertEqual((c["intent"]["rev"], self.simget("/api/v1/state")["config"]["rev"]), (1, 5))   # NOT overwritten
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/config/adopt").status_code, 200)
        c = self.cfg(); self.assertEqual((c["intent"]["rev"], c["drift"], c["intent"]["doc"]["relays"][0]["ceiling_s"]), (5, None, 1800))

    def test_drift_device_ahead_overwrite(self):
        self.online(); self.put(doc())
        ahead = doc(ceiling_s=1800); ahead["rev"] = 9
        httpx.put(self.sim.url + "/api/v1/config", json=ahead, headers=self.sh)
        wait(lambda: self.cfg()["drift"] == "device_ahead", "drift")
        r = self.hub.post("/api/v1/tanks/tank1/config/overwrite"); self.assertEqual((r.status_code, r.json()["rev"], r.json()["state"]), (200, 10, "applied"))
        s = self.simget("/api/v1/state"); self.assertEqual((s["config"]["rev"], s["relays"]["light"]["ceiling_s"]), (10, 23400))
        self.assertIsNone(self.cfg()["drift"])

    def test_override_proxy_and_live_relay(self):
        self.online(); self.put(doc()); self.simpost("/sim/advance", {"seconds": 5})
        r = self.hub.post("/api/v1/tanks/tank1/relays/light/override", json={"state": "on", "ttl_s": 600, "id": "o1"}); self.assertEqual(r.status_code, 200)
        wait(lambda: self.hub.get("/api/v1/tanks/tank1/state").json()["state"]["relays"].get("light", {}).get("reason") == "override", "relay frame")
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/relays/nope/override", json={"state": "on", "ttl_s": 5}).status_code, 404)
        self.assertEqual(self.hub.delete("/api/v1/tanks/tank1/relays/light/override").json(), {"cancelled": True})

    def test_ws_events_and_samples_ingested(self):
        self.online(); self.put(doc()); self.simpost("/sim/advance", {"seconds": 130})   # crosses 14:00
        ev = lambda: [e for e in self.hub.get("/api/v1/tanks/tank1/events?limit=200").json()["events"] if e["type"] == "relay_changed"]
        wait(lambda: any(e["data"]["on"] and e["data"]["relay"] == "light" for e in ev()), "relay_changed on")
        seqs = [(e["boot_id"], e["seq"]) for e in self.hub.get("/api/v1/tanks/tank1/events?limit=200").json()["events"] if e["source"] == "device"]
        self.assertEqual(len(seqs), len(set(seqs)))                                          # dedup by (boot_id, seq)
        wait(lambda: self.hub.get("/api/v1/tanks/tank1/history").json()["samples"], "ws sample")

    def test_light_pump_and_feeding_send_a_message(self):
        self.online(); sent = []
        async def grab(n): sent.append((n["rule"]["name"], n["message"]))
        self.hub.app.state.hub.notifier.dispatch = grab
        c = self.hub.app.state.hub.conns["tank1"]
        wait(lambda: c.streaming, "live socket"); time.sleep(0.2); sent.clear()
        def event(seq, type, data):
            self.hub.portal.call(c.on_frame, {"type": "event", "boot_id": 7, "data": {"seq": seq, "t": "2026-12-16T08:30:00Z", "type": type, "data": data}})
        event(901, "relay_changed", {"relay": "light", "on": True, "reason": "schedule"})
        event(902, "relay_changed", {"relay": "pump", "on": False, "reason": "override"})
        event(903, "fed", {"angle": 90, "portions": 2})
        event(904, "override_started", {"relay": "pump"})
        time.sleep(0.2)
        self.assertEqual(sent, [("Light on", "The light turned on, on its timer."),
                                ("Pump off", "The pump turned off, switched by hand."),
                                ("Fed", "The feeder dropped food (2 portions).")])

    def test_identity_mismatch_never_pushes(self):
        self.add(id="tank9"); wait(lambda: self.status("tank9") == "identity_mismatch", "mismatch")
        d = doc(); d["device"]["id"] = "tank9"
        r = self.put(d, id="tank9"); self.assertEqual((r.status_code, r.json()["state"]), (202, "pending"))
        time.sleep(0.3); self.assertEqual(self.simget("/api/v1/state")["config"]["rev"], 0)

    def test_auth_failed(self):
        self.add(token="wrong"); wait(lambda: self.status() == "auth_failed", "auth_failed")

    def test_reconnect_after_device_restart(self):
        self.online(); self.put(doc())
        self.sim.stop(); wait(lambda: self.status() in ("connecting", "offline"), "drop", 15)     # one request in flight may take the hub 8 s to give up on
        wait(lambda: self.status() == "offline", "offline after grace")
        self.sim.start(); wait(lambda: self.status() == "online", "back online")
        n = [e for e in self.hub.get("/api/v1/tanks/tank1/events").json()["events"] if e["type"] == "device_online"]; self.assertGreaterEqual(len(n), 2)
        self.assertEqual(self.cfg()["intent"]["rev"], 1)

if __name__ == "__main__":
    unittest.main()
