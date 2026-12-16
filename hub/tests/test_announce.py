"""A device whose IP changed reports in with its own token; the hub follows it."""
import pathlib, sys, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.main import create_app

PW = "unit-test-only-pw"

class Announce(unittest.TestCase):
    def setUp(self):
        self.hub = TestClient(create_app(":memory:", admin_password=PW, tick_s=3600)); self.hub.__enter__(); self.addCleanup(self.hub.__exit__, None, None, None)
        r = self.hub.post("/api/v1/auth/login", json={"name": "admin", "password": PW})
        self.hub.post("/api/v1/tanks", json={"id": "tank1", "name": "One", "address": "http://192.168.2.10", "token": "device-token"}, headers={"X-TankCtl-CSRF": r.json()["csrf"]})
        self.st = self.hub.app.state.hub.store
        self.hub.cookies.clear(); self.dev = self.hub                        # a device: no cookie, no CSRF header (same client, so same event loop)
    def say(self, ip, id="tank1", token="device-token", **kw):
        return self.dev.post("/api/v1/announce", json={"id": id, "ip": ip, **kw}, headers={"Authorization": f"Bearer {token}"})
    def test_a_new_address_is_saved_once_and_noted(self):
        r = self.say("192.168.2.55"); self.assertEqual((r.status_code, r.json()), (200, {"address": "http://192.168.2.55", "changed": True}), r.text)
        self.assertEqual(self.st.tank("tank1")["address"], "http://192.168.2.55")
        self.assertEqual(self.hub.app.state.hub.conns["tank1"].tank["address"], "http://192.168.2.55")      # reconnected there
        self.assertFalse(self.say("192.168.2.55").json()["changed"])
        self.assertEqual([e["data"] for e in self.st.events("tank1", type="address_changed")], [{"from": "http://192.168.2.10", "to": "http://192.168.2.55"}])
    def test_a_non_default_port_is_kept(self):
        self.assertEqual(self.say("192.168.2.55", port=8081).json()["address"], "http://192.168.2.55:8081")
    def test_wrong_token_or_unknown_tank_changes_nothing_and_looks_the_same(self):
        a, b = self.say("192.168.2.55", token="nope"), self.say("192.168.2.55", id="ghost")
        self.assertEqual((a.status_code, b.status_code, a.json()), (401, 401, b.json()))
        self.assertEqual(self.dev.post("/api/v1/announce", json={"id": "tank1", "ip": "192.168.2.55"}).status_code, 401)
        self.assertEqual(self.st.tank("tank1")["address"], "http://192.168.2.10")
    def test_only_home_network_addresses_are_accepted(self):              # the hub sends the token wherever this points
        for bad in ("8.8.8.8", "127.0.0.1", "169.254.1.1", "0.0.0.0", "evil.example", "192.168.2.55/x", "", None, 5):
            self.assertEqual(self.say(bad).status_code, 422, bad)
        for port in (0, 70000, "80", True): self.assertEqual(self.say("192.168.2.55", port=port).status_code, 422, port)
    def test_repeated_bad_tokens_are_slowed_down(self):
        codes = [self.say("192.168.2.55", token="nope").status_code for _ in range(25)]
        self.assertEqual((codes[0], codes[-1]), (401, 429))
    def test_a_device_token_opens_nothing_else(self):
        self.assertEqual(self.dev.get("/api/v1/tanks", headers={"Authorization": "Bearer device-token"}).status_code, 401)

if __name__ == "__main__": unittest.main()
