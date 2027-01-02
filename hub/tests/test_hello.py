"""A new device says hello; it waits until a signed-in person accepts or rejects it."""
import pathlib, sys, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.main import create_app

PW = "unit-test-only-pw"
TOKEN = "t" * 32

class Hello(unittest.TestCase):
    def setUp(self):
        self.hub = TestClient(create_app(":memory:", admin_password=PW, tick_s=3600)); self.hub.__enter__(); self.addCleanup(self.hub.__exit__, None, None, None)
        self.h = {"X-TankCtl-CSRF": self.hub.post("/api/v1/auth/login", json={"name": "admin", "password": PW}).json()["csrf"]}
        self.st = self.hub.app.state.hub.store
    def hello(self, id="tank2", ip="192.168.2.60", token=TOKEN, **kw):
        return self.hub.post("/api/v1/hello", json={"id": id, "ip": ip, "token": token, "mac": "AA:BB", "fw": "3.0.0", **kw})
    def pending(self): return self.hub.get("/api/v1/pending").json()["pending"]
    def accept(self, id="tank2", name="Office", key=None):
        if key is None: key = next((p["key"] for p in self.hub.get("/api/v1/pending").json().get("pending", []) if p["id"] == id), "")
        return self.hub.post(f"/api/v1/pending/{id}/accept", json={"name": name, "key": key}, headers=self.h)
    def test_waits_until_accepted_and_never_shows_the_token(self):
        self.assertEqual(self.hello().json(), {"status": "pending"})
        self.hello(ip="192.168.2.61")                                          # said again: still one, at the newest address
        p = self.pending(); self.assertEqual([(x["id"], x["address"], x["mac"], x["replaces"]) for x in p], [("tank2", "http://192.168.2.61", "AA:BB", False)])
        self.assertNotIn("token", p[0]); self.assertIsNone(self.st.tank("tank2"))
        self.assertEqual(self.accept().status_code, 200)
        t = self.st.tank("tank2"); self.assertEqual((t["name"], t["address"], t["token"]), ("Office", "http://192.168.2.61", TOKEN))
        self.assertEqual((self.pending(), self.hello(ip="192.168.2.61").json()), ([], {"status": "accepted"}))
    def test_a_rejected_device_stays_quiet_until_it_has_a_new_token(self):
        self.hello()
        self.assertEqual(self.hub.delete("/api/v1/pending/tank2", headers=self.h).status_code, 200)
        self.assertEqual((self.hello().json(), self.pending()), ({"status": "rejected"}, []))
        self.assertEqual(self.hello(token="n" * 32).json(), {"status": "pending"})
    def test_an_existing_tank_with_another_token_is_flagged_and_untouched(self):
        self.hello(); self.accept()
        self.assertEqual(self.hello(token="x" * 32, ip="192.168.2.99").json(), {"status": "pending"})
        self.assertTrue(self.pending()[0]["replaces"])
        self.assertEqual(self.st.tank("tank2")["address"], "http://192.168.2.60")
    def test_refuses_bad_input_and_floods(self):
        for kw in (dict(id="a b"), dict(ip="8.8.8.8"), dict(ip="x"), dict(token="short"), dict(token=5), dict(mac="m" * 40), dict(port=0)):
            self.assertEqual(self.hello(**kw).status_code, 422, kw)
        codes = [self.hello(id=f"n{i}").status_code for i in range(25)]
        self.assertEqual(codes[-1], 429); self.assertLessEqual(len(self.pending()), 20)
    def test_accept_refuses_an_entry_swapped_since_it_was_seen(self):
        self.hello(); seen = self.pending()[0]["key"]
        self.hello(token="x" * 32, ip="192.168.2.99")
        self.assertEqual((self.accept(key=seen).status_code, self.st.tank("tank2")), (409, None))
    def test_rejected_entries_do_not_fill_the_queue(self):
        for i in range(8): self.st.put_pending(f"r{i}", "http://192.168.2.9", TOKEN, "", "", 1); self.st.reject_pending(f"r{i}")
        for i in range(12): self.st.put_pending(f"s{i}", "http://192.168.2.9", TOKEN, "", "", 1); self.st.reject_pending(f"s{i}")
        self.assertEqual(self.hello().json(), {"status": "pending"})
    def test_a_huge_body_is_refused_before_login(self):
        self.assertEqual(self.hello(mac="m" * 10000).status_code, 413)
    def test_only_a_signed_in_person_can_look_or_accept(self):
        self.hello(); self.hub.cookies.clear()
        self.assertEqual((self.hub.get("/api/v1/pending").status_code, self.accept().status_code), (401, 401))

if __name__ == "__main__": unittest.main()
