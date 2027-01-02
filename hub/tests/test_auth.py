"""Human auth (cookie session + CSRF + API tokens + login rate limit) and the browser /ws fan-out."""
import pathlib, sys, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
import httpx
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from test_hub import SimServer, free_port, wait, START, doc, create_sim
from app.main import create_app

A = "/api/v1"
class Auth(unittest.TestCase):
    def setUp(self):
        self.c = TestClient(create_app(":memory:", admin_password="correct horse", backoff=(0.05, 0.1))); self.c.__enter__(); self.addCleanup(self.c.__exit__, None, None, None)
    def login(self, pw="correct horse", name="admin"): return self.c.post(f"{A}/auth/login", json={"name": name, "password": pw})

    def test_unauthenticated_rejected_healthz_open(self):
        r = self.c.get(f"{A}/tanks"); self.assertEqual((r.status_code, r.json()["error"]["code"]), (401, "unauthorized"))
        self.assertEqual(self.c.get("/healthz").status_code, 200)

    def test_login_session_csrf_logout(self):
        self.assertEqual(self.login("wrong").status_code, 401)
        r = self.login(); self.assertEqual(r.status_code, 200); csrf = r.json()["csrf"]
        self.assertIn("httponly", r.headers["set-cookie"].lower()); self.assertIn("samesite=lax", r.headers["set-cookie"].lower())
        self.assertEqual(self.c.get(f"{A}/tanks").status_code, 200)
        me = self.c.get(f"{A}/auth/me").json(); self.assertEqual((me["user"], me["csrf"]), ("admin", csrf))
        body = {"id": "t1", "address": "http://127.0.0.1:9", "token": "x"}
        r = self.c.post(f"{A}/tanks", json=body); self.assertEqual((r.status_code, r.json()["error"]["code"]), (403, "csrf"))
        self.assertEqual(self.c.post(f"{A}/tanks", json=body, headers={"X-TankCtl-CSRF": "bad"}).status_code, 403)
        self.assertEqual(self.c.post(f"{A}/tanks", json=body, headers={"X-TankCtl-CSRF": csrf}).status_code, 201)
        self.assertEqual(self.c.post(f"{A}/auth/logout", headers={"X-TankCtl-CSRF": csrf}).status_code, 200)
        self.assertEqual(self.c.get(f"{A}/tanks").status_code, 401)

    def test_skipping_setup_is_remembered_for_the_user_in_every_browser(self):
        h = {"X-TankCtl-CSRF": self.login().json()["csrf"]}
        self.assertFalse(self.c.get(f"{A}/auth/me").json()["setup_skipped"])
        self.assertEqual(self.c.post(f"{A}/auth/setup-skipped").status_code, 403)          # CSRF as for any change
        self.assertEqual(self.c.post(f"{A}/auth/setup-skipped", headers=h).status_code, 200)
        other = TestClient(self.c.app); other.post(f"{A}/auth/login", json={"name": "admin", "password": "correct horse"})
        self.assertTrue(other.get(f"{A}/auth/me").json()["setup_skipped"])

    def test_login_rate_limit(self):
        codes = [self.login("nope").status_code for _ in range(6)]
        self.assertEqual(codes, [401] * 5 + [429])
        self.assertEqual(self.login().status_code, 429)                                   # even the right password while limited

    def test_api_token_needs_no_csrf_and_can_be_revoked(self):
        csrf = self.login().json()["csrf"]
        tok = self.c.post(f"{A}/auth/tokens", json={"name": "ci"}, headers={"X-TankCtl-CSRF": csrf}).json()["token"]; self.assertTrue(tok.startswith("hub_"))
        if True:                                                                          # other = a client without the cookie jar (no lifespan re-run)
            other = TestClient(self.c.app); h = {"Authorization": f"Bearer {tok}"}
            self.assertEqual(other.get(f"{A}/tanks", headers=h).status_code, 200)
            self.assertEqual(other.post(f"{A}/alerts/rules", json={"name": "x", "type": "tds_range", "params": {}}, headers=h).status_code, 201)   # write without CSRF
            self.assertEqual(other.get(f"{A}/tanks", headers={"Authorization": "Bearer hub_wrong"}).status_code, 401)
            self.assertEqual(self.c.delete(f"{A}/auth/tokens/ci", headers={"X-TankCtl-CSRF": csrf}).status_code, 200)
            self.assertEqual(other.get(f"{A}/tanks", headers=h).status_code, 401)

    def test_change_password(self):
        csrf = self.login().json()["csrf"]; h = {"X-TankCtl-CSRF": csrf}
        self.assertEqual(self.c.post(f"{A}/auth/password", json={"old": "bad", "new": "another long one"}, headers=h).status_code, 401)
        self.assertEqual(self.c.post(f"{A}/auth/password", json={"old": "correct horse", "new": "short"}, headers=h).status_code, 422)
        self.assertEqual(self.c.post(f"{A}/auth/password", json={"old": "correct horse", "new": "another long one"}, headers=h).status_code, 200)
        self.c.post(f"{A}/auth/logout", headers=h)
        self.assertEqual(self.login("another long one").status_code, 200)

class Live(unittest.TestCase):
    def setUp(self):
        self.sim = SimServer(free_port(), create_sim(token="tok", device_id="tank1", start_utc=START)); self.addCleanup(self.sim.stop)
        self.sh = {"Authorization": "Bearer tok"}
        self.c = TestClient(create_app(":memory:", admin_password="correct horse", backoff=(0.05, 0.1), tick_s=0.1, offline_after_s=0.3)); self.c.__enter__(); self.addCleanup(self.c.__exit__, None, None, None)
        self.csrf = self.c.post(f"{A}/auth/login", json={"name": "admin", "password": "correct horse"}).json()["csrf"]; self.h = {"X-TankCtl-CSRF": self.csrf}
        self.c.post(f"{A}/tanks", json={"id": "tank1", "name": "Tank One", "address": self.sim.url, "token": "tok"}, headers=self.h)
        wait(lambda: self.c.get(f"{A}/tanks/tank1").json()["status"] == "online", "online")
    def adv(self, s): httpx.post(self.sim.url + "/sim/advance", json={"seconds": s}, headers=self.sh)
    def until(self, ws, pred, n=200):
        for _ in range(n):
            m = ws.receive_json()
            if pred(m): return m
        raise AssertionError("message not seen")

    def test_ws_requires_session_and_same_origin(self):
        anon = TestClient(self.c.app)
        with self.assertRaises(WebSocketDisconnect) as cm:
            with anon.websocket_connect("/ws") as ws: ws.receive_json()
        self.assertEqual(cm.exception.code, 4401)
        with self.assertRaises(WebSocketDisconnect) as cm:
            with self.c.websocket_connect("/ws", headers={"origin": "http://evil.example"}) as ws: ws.receive_json()
        self.assertEqual(cm.exception.code, 4403)

    def test_hello_then_live_relay_event_and_config(self):
        with self.c.websocket_connect("/ws") as ws:
            hello = ws.receive_json(); self.assertEqual(hello["type"], "hello")
            self.assertEqual([(t["id"], t["status"]) for t in hello["data"]["tanks"]], [("tank1", "online")])
            r = self.c.put(f"{A}/tanks/tank1/config", json={"doc": doc()}, headers=self.h); self.assertEqual(r.status_code, 200)
            self.until(ws, lambda m: m["type"] == "config_pending" and m["data"]["rev"] == 1)
            self.until(ws, lambda m: m["type"] == "config_applied" and m["data"]["rev"] == 1)
            self.adv(130)                                                                  # crosses 14:00 -> light on
            seen = []; self.until(ws, lambda m: seen.append(m) or (any(x["type"] == "relay" and x["data"]["name"] == "light" and x["data"]["on"] for x in seen)
                                                                   and any(x["type"] == "event" and x["data"]["type"] == "relay_changed" for x in seen)))
            self.assertTrue(all(x["tank_id"] == "tank1" for x in seen if x["type"] != "pong"))
            ws.send_json({"op": "ping"}); self.until(ws, lambda m: m["type"] == "pong")

    def test_config_rejected_message_and_sub_filter(self):
        with self.c.websocket_connect("/ws") as ws:
            ws.receive_json(); ws.send_json({"op": "sub", "tanks": ["nope"]}); ws.send_json({"op": "ping"})
            self.until(ws, lambda m: m["type"] == "pong")
            bad = doc(); bad["relays"][1]["gpio"] = 26
            self.c.put(f"{A}/tanks/tank1/config", json={"doc": bad}, headers=self.h); self.adv(20)
            ws.send_json({"op": "ping"}); seen = []
            m = self.until(ws, lambda m: seen.append(m["type"]) or m["type"] == "pong")
            self.assertEqual([t for t in seen if t != "pong"], [])                         # filtered out: tank1 messages not delivered
            ws.send_json({"op": "sub", "tanks": ["tank1"]})
            bad2 = doc(ceiling_s=60); bad2["relays"][1]["gpio"] = 26
            self.c.put(f"{A}/tanks/tank1/config", json={"doc": bad2}, headers=self.h)
            m = self.until(ws, lambda m: m["type"] == "config_rejected"); self.assertEqual(m["data"]["errors"][0]["pointer"], "/relays/1/gpio")

    def test_tank_status_and_alert_messages(self):
        rid = next(r["id"] for r in self.c.get(f"{A}/alerts/rules").json()["rules"] if r["type"] == "device_offline")
        self.c.patch(f"{A}/alerts/rules/{rid}", json={"params": {"for_s": 0, "resolve_s": 0}}, headers=self.h)
        with self.c.websocket_connect("/ws") as ws:
            ws.receive_json(); self.sim.stop()
            self.until(ws, lambda m: m["type"] == "tank_status" and m["data"]["status"] == "offline")
            m = self.until(ws, lambda m: m["type"] == "alert_firing"); self.assertEqual((m["tank_id"], m["data"]["rule"]["type"]), ("tank1", "device_offline"))
            self.sim.start()
            self.until(ws, lambda m: m["type"] == "tank_status" and m["data"]["status"] == "online")
            self.until(ws, lambda m: m["type"] == "alert_resolved")

if __name__ == "__main__":
    unittest.main()
