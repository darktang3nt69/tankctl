"""A board's data is untrusted, and a session that has ended gets nothing more."""
import asyncio, pathlib, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
import httpx
from starlette.websockets import WebSocketDisconnect
from app.conn import Conn, Fault, clean_event, clean_state
from app.main import create_app
from app.store import Store

PW = "unit-test-only-pw"

class Untrusted(unittest.TestCase):
    def test_a_badly_shaped_state_is_cut_down(self):
        s = clean_state({"time": 5, "fw": 7, "sensors": {"water_temp": {"valid": True, "value": "hot"}, "tds": 3},
                         "relays": {"light": {"on": True}, "../../x?": {"on": True}, "pump": None}})
        self.assertEqual((s["time"], s["relays"], s["sensors"], "fw" in s), ({}, {"light": {"on": True}}, {"water_temp": {"valid": True, "value": None}}, False))
        self.assertRaises(ValueError, clean_state, [])

    def test_a_badly_shaped_event_is_dropped_or_emptied(self):
        e = {"seq": 1, "t": "2026-01-01T00:00:00Z", "type": "fed", "data": None}
        self.assertEqual(clean_event(e)["data"], {})
        self.assertIsNone(clean_event({**e, "type": "__proto__x y"}))
        self.assertIsNone(clean_event({**e, "type": "relay_changed", "data": {"relay": "../x", "on": True}}))

    def test_old_events_are_pruned_and_notes_kept(self):
        st = Store(":memory:")
        st.add_event("a", 0, None, "2026-01-01T00:00:00Z", "note", {}, "user")
        for i in range(5): st.add_event("a", 1, i, "2026-01-01T00:00:00Z", "fed", {}, "device")
        st.prune_events(keep=2)
        self.assertEqual([e["type"] for e in st.events("a")], ["fed", "fed", "note"])

    def test_the_token_is_never_sent_to_a_host_that_cannot_prove_it_holds_it(self):
        async def run():
            seen = []
            def impostor(request):
                seen.append(request.headers.get("authorization"))
                return httpx.Response(200, json={"id": "a"})                  # knows the public id, not the token
            st = Store(":memory:"); st.add_tank("a", "A", "http://192.168.2.9", "t" * 32); st.set_proven("a")
            c = Conn(type("Hub", (), {"store": st})(), st.tank("a")); c.client = httpx.AsyncClient(transport=httpx.MockTransport(impostor), base_url="http://x")
            with self.assertRaises(Fault): await c.session()
            with self.assertRaises(httpx.ConnectError): await c.call("POST", "/feeder")
            await c.client.aclose(); st.db.close()
            self.assertEqual(seen, [None])
        asyncio.run(run())

    def test_board_cannot_write_notes_or_break_the_tank_list(self):
        self.assertIsNone(clean_event({"seq": 1, "t": "2026-01-01T00:00:00Z", "type": "note", "data": {}}))
        self.assertEqual(clean_state({"config": {"rev": "9"}})["config"]["rev"], 0)

    def test_an_endless_reply_is_cut_off(self):
        async def run():
            c = Conn(type("Hub", (), {})(), {"id": "a", "address": "http://192.168.2.9"})
            c.client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"x" * 2000)), base_url="http://x")
            with self.assertRaises(httpx.ReadError): await c.fetch("GET", "/info", limit=1000)
            await c.client.aclose()
        asyncio.run(run())

    def test_restore_ends_every_session(self):
        with tempfile.TemporaryDirectory() as d:
            st = Store(f"{d}/hub.db"); st.set_user("admin", "x"); st.add_session("s", "admin", "c", 1e12)
            st.snapshot(pathlib.Path(d) / "b.db"); st.del_session("s")
            st.restore(pathlib.Path(d) / "b.db")
            self.assertIsNone(st.session("s")); st.db.close()

    def test_an_open_socket_closes_once_signed_out(self):
        with TestClient(create_app(":memory:", admin_password=PW, tick_s=3600)) as hub:
            csrf = hub.post("/api/v1/auth/login", json={"name": "admin", "password": PW}).json()["csrf"]
            with hub.websocket_connect("/ws") as ws:
                ws.receive_json()
                hub.post("/api/v1/auth/logout-all", headers={"X-TankCtl-CSRF": csrf})
                ws.send_json({"op": "ping"})
                with self.assertRaises(WebSocketDisconnect) as e: ws.receive_json()
                self.assertEqual(e.exception.code, 4401)

if __name__ == "__main__": unittest.main()
