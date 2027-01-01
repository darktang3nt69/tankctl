"""Alert engine (pure, injected time), notifier delivery against a capture server, and hub integration with the sim."""
import asyncio, hashlib, hmac, json, pathlib, sys, time, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
import httpx
from starlette.applications import Starlette
from starlette.responses import Response
from starlette.routing import Route
from fastapi.testclient import TestClient
from test_hub import SimServer, free_port, wait, START, doc, create_sim
from app.store import Store
from app.text import compose
from app.alerts.engine import Engine
from app.alerts.rules import active
from app.notify import Notifier
from app.main import create_app

def snap(temp=25.0, valid=True, status="online", **over):
    s = {"time": {"trusted": True}, "config": {"rev": 1, "valid": True}, "relays": {}, "net": {"rssi": -50},
         "sensors": {"water_temp": {"value": temp, "valid": valid}, "tds": {"value": 100.0, "valid": True}}}
    s.update(over); return {"status": status, "state": s}

class Engine_(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:"); self.eng = Engine(self.st)
        self.st.add_tank("tank1", "T1", "http://x", "t"); self.st.add_tank("tank2", "T2", "http://x", "t")
    def rule(self, type="temp_range", **kw):
        p = {"min_c": 20, "max_c": 30, "for_s": 30, "resolve_s": 30, "notify_on_resolve": True} | kw.pop("params", {})
        return self.st.add_rule(kw.pop("name", type), type, kw.pop("tank_id", None), p, kw.pop("severity", "warning"), kw.pop("cooldown_s", 600))
    def ev(self, t, sn, tank="tank1"): return [(n["kind"], n["subject"]) for n in self.eng.evaluate(tank, sn, t)]

    def test_pending_then_firing(self):
        self.rule()
        self.assertEqual(self.ev(0, snap(35)), []); self.assertEqual(self.ev(29, snap(35)), [])
        self.assertEqual(self.ev(30, snap(35)), [("firing", "")]); self.assertEqual(self.ev(31, snap(35)), [])

    def test_pending_resets_when_condition_clears(self):
        self.rule(); self.ev(0, snap(35)); self.ev(10, snap(25)); self.ev(20, snap(35))
        self.assertEqual(self.ev(49, snap(35)), []); self.assertEqual(self.ev(50, snap(35)), [("firing", "")])

    def test_renotify_after_cooldown_and_ack_suppresses(self):
        rid = self.rule(); self.ev(0, snap(35)); self.ev(30, snap(35))
        self.assertEqual(self.ev(629, snap(35)), []); self.assertEqual(self.ev(630, snap(35)), [("renotify", "")])
        self.assertTrue(self.eng.ack(rid, "tank1", ""))
        self.assertEqual(self.ev(1230, snap(35)), []); self.assertEqual(self.ev(2000, snap(35)), [])

    def test_resolve_needs_resolve_s_and_flap_does_not_renotify(self):
        self.rule(); self.ev(0, snap(35)); self.ev(30, snap(35))
        self.assertEqual(self.ev(100, snap(25)), []); self.assertEqual(self.ev(129, snap(25)), [])
        self.assertEqual(self.ev(130, snap(25)), [("resolved", "")]); self.assertEqual(self.ev(131, snap(25)), [])
        self.rule(name="x", type="tds_range", params={"max": 500})                          # unrelated rule must not interfere
        self.ev(200, snap(35)); self.ev(230, snap(35)); self.ev(240, snap(25)); self.assertEqual(self.ev(250, snap(35)), [])   # flap inside resolve window

    def test_no_resolve_notice_when_disabled(self):
        self.rule(params={"notify_on_resolve": False}); self.ev(0, snap(35)); self.ev(30, snap(35)); self.ev(100, snap(25))
        self.assertEqual(self.ev(130, snap(25)), [])

    def test_unknown_when_offline_keeps_state(self):
        self.rule(); self.ev(0, snap(35)); self.ev(30, snap(35))
        self.assertEqual(self.ev(10_000, {"status": "offline", "state": snap(25)["state"]}), [])
        self.assertEqual(self.ev(10_001, snap(35)), [("renotify", "")])                       # still firing (cooldown passed): renotify, never a fresh "firing"

    def test_offline_clears_as_soon_as_the_tank_is_back(self):
        self.st.add_rule("off", "device_offline", None, {"for_s": 60, "notify_on_resolve": True}, "critical", 600)
        off = {"status": "offline", "state": None}
        self.ev(0, off); self.assertEqual(self.ev(60, off), [("firing", "")])
        self.assertEqual(self.ev(70, snap()), [("resolved", "")])                              # no "online" card still saying offline

    def test_a_hub_restart_keeps_the_alert_and_its_ack(self):
        # After a restart every tank is "connecting" for a while: the hub does not know yet whether it is back.
        off, unknown = {"status": "offline", "state": None}, {"status": "connecting", "state": None}
        off_id = self.st.add_rule("off", "device_offline", None, {"for_s": 60, "notify_on_resolve": True}, "critical", 600)
        fault_id = self.st.add_rule("fault", "connection_fault", "tank2", {}, "critical", 600)
        self.ev(0, off); self.ev(60, off); self.ev(0, {"status": "auth_failed", "state": None}, "tank2")
        self.assertTrue(self.eng.ack(off_id, "tank1", "")); self.assertTrue(self.eng.ack(fault_id, "tank2", "auth_failed"))
        for t in (100, 200):
            self.assertEqual(self.ev(t, unknown), []); self.assertEqual(self.ev(t, unknown, "tank2"), [])
        self.assertEqual(self.ev(5000, off), [])                                                 # still the same, acknowledged alert
        self.assertEqual([a["acked"] for a in self.st.active_alerts()], [1, 1])

    def test_a_wait_does_not_count_time_the_tank_was_away(self):
        self.st.add_rule("t", "time_untrusted", None, {"for_s": 300}, "warning", 600)
        bad = snap(time={"trusted": False})
        self.ev(0, bad); self.ev(100, {"status": "offline", "state": None})
        self.assertEqual(self.ev(400, bad), [])                                                  # a restart starts the five minutes again
        self.assertEqual(self.ev(700, bad), [("firing", "")])

    def test_tank_rule_overrides_global(self):
        self.rule(); self.rule(name="t1", tank_id="tank1", params={"min_c": 10, "max_c": 40})
        self.ev(0, snap(35)); self.assertEqual(self.ev(30, snap(35)), [])
        self.ev(0, snap(35), "tank2"); self.assertEqual(self.ev(30, snap(35), "tank2"), [("firing", "")])

    def test_conditions(self):
        S = snap()["state"]
        self.assertEqual(active("device_offline", {}, {"status": "offline", "state": S}), [("", "The tank is not answering")])
        self.assertEqual(active("device_offline", {}, snap()), [])
        self.assertEqual([s for s, _ in active("connection_fault", {}, {"status": "auth_failed", "state": None})], ["auth_failed"])
        self.assertEqual(active("temp_range", {"min_c": 20, "max_c": 30}, snap(valid=False)), [])      # invalid is sensor_invalid's job
        self.assertEqual([s for s, _ in active("sensor_invalid", {}, snap(valid=False))], ["water_temp"])
        self.assertEqual([s for s, _ in active("cutoff_tripped", {}, snap(relays={"light": {"latched": True}, "pump": {"latched": False}}))], ["light"])
        self.assertEqual(len(active("time_untrusted", {}, snap(time={"trusted": False}))), 1)
        self.assertEqual(len(active("config_invalid", {}, snap(config={"rev": 3, "valid": False}))), 1)
        self.assertEqual(active("config_invalid", {}, snap(config={"rev": 0, "valid": False})), [])    # fresh device is not "invalid"
        self.assertEqual(len(active("wifi_weak", {"rssi": -80}, snap(net={"rssi": -90}))), 1)
        self.assertIsNone(active("temp_range", {"min_c": 20, "max_c": 30}, {"status": "connecting", "state": None}))

def capture_app(script=None):
    got, script = [], list(script or [])
    async def h(request):
        got.append({"path": request.url.path, "headers": dict(request.headers), "body": await request.body()})
        return Response(status_code=script.pop(0) if script else 200)
    app = Starlette(routes=[Route("/{p:path}", h, methods=["POST"])]); app.got = got; return app

def notice(kind="firing", sev="critical", msg="tank is offline", subject=""):
    return {"kind": kind, "tank_id": "tank1", "tank_name": "Tank One", "subject": subject, "message": msg, "ts": 1000,
            "rule": {"id": 1, "name": "device_offline", "type": "device_offline", "severity": sev, "notify_targets": None}}

class Notify(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:"); self.app = capture_app(); self.srv = SimServer(free_port(), self.app); self.addCleanup(self.srv.stop)
        self.n = Notifier(self.st, retry=(0, 0, 0))
    def run_(self, c): return asyncio.run(c)

    def test_ntfy_request_shape(self):
        t = {"id": 1, "name": "n", "kind": "ntfy", "config": {"server": self.srv.url, "topic": "tanks", "token": "tk_1"}}
        self.run_(self.n.send(t, notice())); r = self.app.got[0]
        self.assertEqual((r["path"], r["body"].decode()), ("/tanks", compose(notice())))
        h = r["headers"]; self.assertEqual((h["title"], h["priority"], h["authorization"]), ("Tank One: device_offline", "5", "Bearer tk_1"))
        self.assertIn("rotating_light", h["tags"])
        self.run_(self.n.send(t, notice("resolved", "warning", "back"))); h = self.app.got[1]["headers"]
        self.assertEqual((h["priority"], h["tags"]), ("4", "white_check_mark"))

    def test_webhook_signature(self):
        t = {"id": 2, "name": "w", "kind": "webhook", "config": {"url": self.srv.url + "/hook", "secret": "s3"}}
        self.run_(self.n.send(t, notice())); r = self.app.got[0]
        self.assertEqual(r["headers"]["x-tankctl-signature"], hmac.new(b"s3", r["body"], hashlib.sha256).hexdigest())
        self.assertEqual(json.loads(r["body"]), {"tank_id": "tank1", "rule": "device_offline", "severity": "critical", "state": "firing", "message": "tank is offline", "details": compose(notice()), "ts": 1000})

    def test_discord_embed(self):
        t = {"id": 3, "name": "d", "kind": "discord", "config": {"url": self.srv.url + "/api/webhooks/1/abc"}}
        self.run_(self.n.send(t, notice())); r = self.app.got[0]
        self.assertEqual(r["path"], "/api/webhooks/1/abc")
        e = json.loads(r["body"])["embeds"][0]
        self.assertEqual((e["title"], e["description"], e["color"]), ("Tank One: device_offline", compose(notice(), bold=lambda s: f"**{s}**"), 0xE74C3C))
        self.run_(self.n.send(t, notice("resolved", "warning", "back")))
        self.assertEqual(json.loads(self.app.got[1]["body"])["embeds"][0]["color"], 0x2ECC71)     # resolved is green whatever the severity

    def test_retries_then_succeeds(self):
        self.app.got.clear(); app = capture_app([500, 503, 200]); srv = SimServer(free_port(), app); self.addCleanup(srv.stop)
        t = {"id": 1, "name": "n", "kind": "ntfy", "config": {"server": srv.url, "topic": "x"}}
        self.assertTrue(self.run_(self.n.send(t, notice()))); self.assertEqual(len(app.got), 3)

    def test_total_failure_logged(self):
        app = capture_app([500] * 9); srv = SimServer(free_port(), app); self.addCleanup(srv.stop)
        self.st.add_tank("tank1", "T", "http://x", "t")
        t = {"id": 1, "name": "n", "kind": "ntfy", "config": {"server": srv.url, "topic": "x"}}
        self.assertFalse(self.run_(self.n.send(t, notice())))
        self.assertIn("notify_failed", [e["type"] for e in self.st.events("tank1")])

    def test_rate_limit_and_suppressed_summary(self):
        t = {"id": 1, "name": "n", "kind": "ntfy", "config": {"server": self.srv.url, "topic": "x"}}
        async def go():
            for _ in range(32): await self.n.send(t, notice(), now=100.0)
            await self.n.send(t, notice(msg="later"), now=100.0 + 601)
        self.run_(go()); self.assertEqual(len(self.app.got), 31)                              # 30 + the post-window one
        self.assertIn("2 suppressed", self.app.got[-1]["body"].decode())

class Integration(unittest.TestCase):
    def setUp(self):
        self.sim = SimServer(free_port(), create_sim(token="tok", device_id="tank1", start_utc=START)); self.addCleanup(self.sim.stop)
        self.cap = capture_app(); self.csrv = SimServer(free_port(), self.cap); self.addCleanup(self.csrv.stop)
        self.hub = TestClient(create_app(":memory:", backoff=(0.05, 0.1), offline_after_s=0.3, tick_s=0.1, notify_retry=(0, 0, 0))); self.hub.__enter__()
        self.addCleanup(self.hub.__exit__, None, None, None)
        self.sh = {"Authorization": "Bearer tok"}
        self.hub.post("/api/v1/tanks", json={"id": "tank1", "name": "Tank One", "address": self.sim.url, "token": "tok"})
        wait(lambda: self.hub.get("/api/v1/tanks/tank1").json()["status"] == "online", "online")
        r = self.hub.post("/api/v1/notify/targets", json={"name": "n", "kind": "ntfy", "config": {"server": self.csrv.url, "topic": "tanks"}}); self.assertEqual(r.status_code, 201)
    def rid(self, type): return next(r["id"] for r in self.hub.get("/api/v1/alerts/rules").json()["rules"] if r["type"] == type)
    def tune(self, type, **p): self.assertEqual(self.hub.patch(f"/api/v1/alerts/rules/{self.rid(type)}", json={"params": {"for_s": 0, "resolve_s": 0, **p}}).status_code, 200)
    def bodies(self): return [r["body"].decode() for r in self.cap.got]
    def adv(self, s): httpx.post(self.sim.url + "/sim/advance", json={"seconds": s}, headers=self.sh)

    def test_defaults_seeded_and_crud(self):
        types = {r["type"] for r in self.hub.get("/api/v1/alerts/rules").json()["rules"]}
        self.assertTrue({"device_offline", "temp_range", "sensor_invalid", "cutoff_tripped", "time_untrusted", "config_invalid", "connection_fault"} <= types)
        self.assertEqual(self.hub.post("/api/v1/alerts/rules", json={"name": "x", "type": "nope", "params": {}}).status_code, 422)
        r = self.hub.post("/api/v1/alerts/rules", json={"name": "tds", "type": "tds_range", "params": {"max": 500}, "severity": "info"}); self.assertEqual(r.status_code, 201)
        self.assertEqual(self.hub.delete(f"/api/v1/alerts/rules/{r.json()['id']}").status_code, 200)

    def test_discord_target_needs_a_real_webhook_address(self):
        for bad in ("http://discord.com/api/webhooks/1/a", "https://example.com/api/webhooks/1/a", "https://discord.com/api/webhooks/x/a", ""):
            r = self.hub.post("/api/v1/notify/targets", json={"name": "d", "kind": "discord", "config": {"url": bad}}); self.assertEqual(r.status_code, 422, bad)
        r = self.hub.post("/api/v1/notify/targets", json={"name": "d", "kind": "discord", "config": {"url": "https://discord.com/api/webhooks/123/abc-DEF_9"}}); self.assertEqual(r.status_code, 201)

    def test_the_same_destination_is_not_added_twice(self):
        url = {"name": "d", "kind": "discord", "config": {"url": "https://discord.com/api/webhooks/123/abc"}}
        self.assertEqual(self.hub.post("/api/v1/notify/targets", json=url).status_code, 201)
        r = self.hub.post("/api/v1/notify/targets", json=url); self.assertEqual((r.status_code, r.json()["error"]["code"]), (409, "exists"))
        n = {"name": "p", "kind": "ntfy", "config": {"topic": "tanks"}}
        self.assertEqual(self.hub.post("/api/v1/notify/targets", json=n).status_code, 201)
        self.assertEqual(self.hub.post("/api/v1/notify/targets", json=n).status_code, 409)
        self.assertEqual(self.hub.post("/api/v1/notify/targets", json={**n, "config": {"topic": "other"}}).status_code, 201)

    def test_target_test_endpoint(self):
        tid = self.hub.get("/api/v1/notify/targets").json()["targets"][0]["id"]
        self.assertEqual(self.hub.post(f"/api/v1/notify/targets/{tid}/test").json(), {"delivered": True})
        self.assertEqual(len(self.cap.got), 1)

    def test_sensor_invalid_fires_and_resolves_via_ntfy(self):
        self.tune("sensor_invalid", notify_on_resolve=True)
        httpx.post(self.sim.url + "/sim/sensor", json={"valid": False}, headers=self.sh); self.adv(10)
        wait(lambda: any("water temperature sensor" in b for b in self.bodies()), "firing notice")
        act = self.hub.get("/api/v1/alerts/active").json()["active"]; self.assertEqual((act[0]["tank_id"], act[0]["subject"], act[0]["state"]), ("tank1", "water_temp", "firing"))
        self.assertEqual(self.cap.got[-1]["headers"]["title"].startswith("Tank One"), True)
        httpx.post(self.sim.url + "/sim/sensor", json={"valid": True}, headers=self.sh); self.adv(10)
        wait(lambda: any("back to normal" in b.lower() for b in self.bodies()), "resolved notice")
        self.assertEqual(self.hub.get("/api/v1/alerts/active").json()["active"], [])
        types = [e["type"] for e in self.hub.get("/api/v1/tanks/tank1/events?limit=200").json()["events"]]
        self.assertIn("alert_fired", types); self.assertIn("alert_resolved", types)

    def test_offline_alert_and_recovery(self):
        self.tune("device_offline")
        self.sim.stop(); wait(lambda: any("not answering" in b for b in self.bodies()), "offline notice")
        self.sim.start(); wait(lambda: any("back to normal" in b.lower() for b in self.bodies()), "recovery notice")

if __name__ == "__main__":
    unittest.main()


class RangeMessageTest(unittest.TestCase):
    def test_message_says_which_limit_was_crossed(self):
        from app.alerts.rules import active
        snap = lambda v: {"status": "online", "state": {"sensors": {"water_temp": {"value": v, "valid": True}}}}
        self.assertEqual(active("temp_range", {"min_c": 20, "max_c": 30}, snap(33.0)), [("", "Water temperature is 33.0 °C, above the 30 °C limit")])
        self.assertEqual(active("temp_range", {"min_c": 20, "max_c": None}, snap(18.0)), [("", "Water temperature is 18.0 °C, below the 20 °C limit")])
        self.assertEqual(active("temp_range", {"min_c": 20, "max_c": 30}, snap(25.0)), [])


class HistoryStepTest(unittest.TestCase):
    def test_step_averages_each_bucket_and_keeps_the_newest(self):
        st = Store(":memory:")
        for ts, t in ((0, 20.0), (60, 22.0), (120, 24.0), (3600, 30.0)): st.add_sample("t", ts, t, None, 0)
        rows = st.samples("t", 0, 10_000, 100, step=3600)
        self.assertEqual([(r["ts"], r["water_temp"], r["tds"]) for r in rows], [(0, 22.0, None), (3600, 30.0, None)])
        for i in range(10): st.add_sample("t", 7200 + i, 1.0, None, 0)
        newest = st.samples("t", 0, 10_000, 2, step=3600)
        self.assertEqual([r["ts"] for r in newest], [3600, 7200])                     # limit drops the oldest, not the newest
