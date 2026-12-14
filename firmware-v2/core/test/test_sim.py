"""Simulated device (real C++ core behind the doc-04 HTTP/WS API). Run via run_tests.ps1."""
import copy, pathlib, sys, unittest
from datetime import datetime, timedelta, timezone
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "sim"))
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from device_sim import create_app

IST = timezone(timedelta(hours=5, minutes=30))
def utc_at(h, m, s=0): return int(datetime(2026, 12, 16, h, m, s, tzinfo=IST).timestamp())   # Wed 2026-12-16 local
AUTH = {"Authorization": "Bearer tok"}
BASE = {"schema": 1, "rev": 1, "device": {"id": "tank1", "tz": "IST-5:30"},
        "relays": [
            {"name": "light", "kind": "light", "gpio": 26, "coil_active": "LOW", "contact": "NO", "default_state": "off",
             "fail_safe": "off", "ceiling_s": 23400, "mode": "auto", "schedule": {"windows": [{"on": "14:00", "off": "20:00", "days": 127}]}},
            {"name": "pump", "kind": "pump", "gpio": 27, "coil_active": "LOW", "contact": "NC", "default_state": "on",
             "fail_safe": "on", "ceiling_s": None, "mode": "auto", "schedule": None}],
        "sensors": [{"id": "water_temp", "kind": "ds18b20", "gpio": 23}]}
def cfg(rev=1, **mut):
    d = copy.deepcopy(BASE); d["rev"] = rev
    for k, v in mut.items(): d[k] = v
    return d

class Sim(unittest.TestCase):
    def setUp(self, start=utc_at(13, 59)):
        self.c = TestClient(create_app(token="tok", device_id="tank1", start_utc=start))
    def put(self, doc): return self.c.put("/api/v1/config", json=doc, headers=AUTH)
    def adv(self, s): return self.c.post("/sim/advance", json={"seconds": s}, headers=AUTH)
    def state(self): return self.c.get("/api/v1/state", headers=AUTH).json()
    def relay(self, n): return self.state()["relays"][n]

    def test_auth_and_info(self):
        i = self.c.get("/api/v1/info").json()
        self.assertEqual((i["id"], i["schema"], i["api"], i["enrolled"]), ("tank1", 1, 1, True))
        for h in ({}, {"Authorization": "Bearer nope"}):
            r = self.c.get("/api/v1/state", headers=h)
            self.assertEqual((r.status_code, r.json()["error"]["code"]), (401, "unauthorized"))

    def test_config_lifecycle(self):
        r = self.put(cfg(1)); self.assertEqual(r.status_code, 200); h = r.json()["hash"]; self.assertEqual(len(h), 16)
        g = self.c.get("/api/v1/config", headers=AUTH).json(); self.assertEqual((g["rev"], g["hash"]), (1, h))
        self.assertEqual(self.put(cfg(1)).status_code, 200)                                     # idempotent
        changed = cfg(1); changed["relays"][0]["ceiling_s"] = 3600
        r = self.put(changed); self.assertEqual((r.status_code, r.json()["error"]["code"], r.json()["error"]["details"]["current_rev"]), (409, "stale_rev", 1))
        bad = cfg(2); bad["relays"][0]["gpio"] = 12
        r = self.put(bad); self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"]["details"]["errors"][0]["pointer"], "/relays/0/gpio")
        dup = cfg(2); dup["relays"][1]["gpio"] = 26
        r = self.put(dup); self.assertEqual((r.status_code, r.json()["error"]["details"]["errors"][0]["pointer"], r.json()["error"]["details"]["errors"][0]["code"]),
                                            (422, "/relays/1/gpio", "dup_gpio"))
        other = cfg(2); other["device"]["id"] = "tank9"
        r = self.put(other); self.assertEqual((r.status_code, r.json()["error"]["code"]), (409, "id_mismatch"))
        self.assertEqual(self.state()["config"]["rev"], 1)                                      # nothing above changed state

    def test_schedule_runs_on_virtual_clock(self):
        self.put(cfg(1)); self.adv(30)
        s = self.state(); self.assertTrue(s["time"]["trusted"]); self.assertEqual(s["time"]["local"][:19], "2026-12-16T13:59:30")
        self.assertEqual((s["relays"]["light"]["on"], s["relays"]["light"]["reason"]), (False, "schedule"))
        self.assertTrue(s["relays"]["pump"]["on"])
        self.adv(60); self.assertEqual(self.relay("light")["on"], True)                         # 14:00:30

    def test_override_flow(self):
        self.put(cfg(1)); self.adv(5)
        body = {"state": "on", "ttl_s": 600, "id": "ov_1"}
        r = self.c.post("/api/v1/relays/light/override", json=body, headers=AUTH); self.assertEqual(r.status_code, 200)
        self.assertEqual((self.relay("light")["on"], self.relay("light")["reason"]), (True, "override"))
        ov = self.relay("light")["override"]; self.assertEqual((ov["state"], ov["id"]), ("on", "ov_1")); self.assertEqual(ov["ttl_s"], 600)
        self.assertEqual(self.c.post("/api/v1/relays/light/override", json=body, headers=AUTH).status_code, 200)   # same id: no-op
        self.adv(300); self.assertAlmostEqual(self.relay("light")["override"]["remaining_s"], 300, delta=2)
        self.adv(301)
        self.assertEqual((self.relay("light")["reason"], self.relay("light")["override"]), ("schedule", None))
        self.assertEqual(self.c.post("/api/v1/relays/nope/override", json=body, headers=AUTH).status_code, 404)
        self.assertEqual(self.c.post("/api/v1/relays/light/override", json={"state": "on", "ttl_s": 0}, headers=AUTH).status_code, 422)
        self.c.post("/api/v1/relays/light/override", json=body | {"id": "ov_2"}, headers=AUTH)
        self.assertEqual(self.c.delete("/api/v1/relays/light/override", headers=AUTH).json(), {"cancelled": True})
        self.assertEqual(self.relay("light")["reason"], "schedule")

    def test_cutoff_latch_and_rearm(self):
        d = cfg(1); d["relays"][0]["ceiling_s"] = 60; d["relays"][0]["schedule"]["windows"][0] = {"on": "00:00", "off": "23:59", "days": 127}
        self.put(d); self.adv(70)
        l = self.relay("light"); self.assertEqual((l["on"], l["latched"], l["reason"]), (False, True, "cutoff_latched"))
        r = self.c.post("/api/v1/relays/light/override", json={"state": "on", "ttl_s": 30}, headers=AUTH)
        self.assertEqual((r.status_code, r.json()["error"]["code"]), (409, "relay_latched"))
        self.assertEqual(self.c.post("/api/v1/relays/light/override", json={"state": "on", "ttl_s": 30, "rearm": True}, headers=AUTH).status_code, 200)
        self.assertEqual(self.c.post("/api/v1/relays/light/rearm", headers=AUTH).json()["error"]["code"], "not_latched")
        types = [e["type"] for e in self.c.get("/api/v1/events", headers=AUTH).json()["events"]]
        self.assertIn("cutoff_tripped", types); self.assertIn("cutoff_rearmed", types)

    def test_time_untrusted_then_set(self):
        self.put(cfg(1)); self.adv(2)
        self.c.post("/sim/rtc", json={"lost_power": True}, headers=AUTH); self.adv(2)
        s = self.state(); self.assertFalse(s["time"]["trusted"]); self.assertEqual(s["relays"]["light"]["reason"], "fail_safe")
        self.assertEqual(self.c.post("/api/v1/relays/light/override", json={"state": "on", "ttl_s": 30}, headers=AUTH).status_code, 200)
        self.assertEqual(self.relay("light")["reason"], "override")
        self.assertEqual(self.c.post("/api/v1/time", json={"utc": utc_at(16, 0)}, headers=AUTH).status_code, 200)
        self.c.delete("/api/v1/relays/light/override", headers=AUTH); self.adv(1)
        s = self.state(); self.assertTrue(s["time"]["trusted"]); self.assertEqual((s["relays"]["light"]["on"], s["relays"]["light"]["reason"]), (True, "schedule"))

    def test_reboot_clears_runtime_keeps_config(self):
        self.put(cfg(1)); self.adv(5)
        self.c.post("/api/v1/relays/light/override", json={"state": "on", "ttl_s": 600}, headers=AUTH)
        b0 = self.state()["boot_id"]
        self.assertEqual(self.c.post("/api/v1/reboot", headers=AUTH).status_code, 200); self.adv(2)
        s = self.state(); self.assertNotEqual(s["boot_id"], b0); self.assertEqual(s["config"]["rev"], 1)
        self.assertIsNone(s["relays"]["light"]["override"])

    def test_events_and_history(self):
        self.put(cfg(1)); self.adv(190)
        s = self.state(); ev = self.c.get(f"/api/v1/events?boot_id={s['boot_id']}&since_seq=0", headers=AUTH).json()
        self.assertEqual(ev["boot_id"], s["boot_id"]); self.assertNotIn("reset", ev)
        types = [e["type"] for e in ev["events"]]; self.assertIn("boot", types); self.assertIn("config_applied", types); self.assertIn("relay_changed", types)
        seqs = [e["seq"] for e in ev["events"]]; self.assertEqual(seqs, sorted(set(seqs)))
        self.assertTrue(self.c.get("/api/v1/events?boot_id=1", headers=AUTH).json()["reset"])
        h = self.c.get("/api/v1/history", headers=AUTH).json(); self.assertGreaterEqual(len(h["samples"]), 3)
        self.assertEqual(set(h["samples"][0]), {"t", "water_temp", "tds", "flags"})

    def test_websocket_stream(self):
        self.put(cfg(1))
        with self.c.websocket_connect("/ws") as ws:
            ws.send_json({"op": "auth", "token": "tok"})
            hello = ws.receive_json(); self.assertEqual((hello["type"], hello["data"]["state"]["config"]["rev"]), ("hello", 1))
            self.adv(120)                                                                          # crosses 14:00
            seen = []
            while True:
                m = ws.receive_json(); seen.append(m)
                if m["type"] == "relay" and m["data"]["name"] == "light" and m["data"]["on"]: break
            self.assertTrue(any(m["type"] == "event" and m["data"]["type"] == "relay_changed" for m in seen))   # events share the stream
        with self.assertRaises(WebSocketDisconnect) as cm:
            with self.c.websocket_connect("/ws") as ws:
                ws.send_json({"op": "auth", "token": "bad"}); ws.receive_json()
        self.assertEqual(cm.exception.code, 4401)

if __name__ == "__main__":
    unittest.main()
