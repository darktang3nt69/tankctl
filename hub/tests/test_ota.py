"""Firmware images: upload, serve to the device, start an update and read its progress (04 §12)."""
import base64, hashlib, pathlib, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.main import create_app

PW = "unit-test-only-pw"
IMAGE = b"\xe9" + b"firmware" * 512
SIG = base64.b64encode(bytes(64)).decode()

class Reply:
    def __init__(self, status, body): self.status_code, self.body = status, body
    def json(self): return self.body

class Ota(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup); self.dir = pathlib.Path(d.name)
        self.hub = TestClient(create_app(":memory:", admin_password=PW, tick_s=3600, firmware_dir=self.dir)); self.hub.__enter__(); self.addCleanup(self.hub.__exit__, None, None, None)
        csrf = self.hub.post("/api/v1/auth/login", json={"name": "admin", "password": PW}).json()["csrf"]
        self.h = {"X-TankCtl-CSRF": csrf}
        self.hub.post("/api/v1/tanks", json={"id": "t1", "name": "One", "address": "http://127.0.0.1:1", "token": "x"}, headers=self.h)
        self.sent, self.answer = [], (202, {"state": "downloading"})
        async def call(method, path, **kw):
            self.sent.append((method, path, kw.get("json"))); self.headers = kw.get("headers"); return Reply(*self.answer)
        self.hub.app.state.hub.conns["t1"].call = call
    def upload(self, version="3.0.1", data=IMAGE, sig=SIG):
        return self.hub.post(f"/api/v1/firmware?version={version}", content=data, headers={**self.h, "X-Firmware-Signature": sig})
    def test_upload_list_delete(self):
        r = self.upload(); self.assertEqual(r.status_code, 201, r.text)
        item = self.hub.get("/api/v1/firmware").json()["firmware"][0]
        self.assertEqual((item["version"], item["size"], item["sha256"]), ("3.0.1", len(IMAGE), hashlib.sha256(IMAGE).hexdigest()))
        self.assertNotIn("token", item)
        self.assertEqual(self.upload().status_code, 409)
        self.assertEqual(self.hub.delete("/api/v1/firmware/3.0.1?force=true", headers=self.h).status_code, 200)
        self.assertEqual((self.hub.get("/api/v1/firmware").json()["firmware"], list(self.dir.iterdir())), ([], []))
    def test_refuses_what_is_not_a_signed_esp32_image(self):
        for kw in (dict(data=b"MZ not firmware"), dict(data=b""), dict(sig=""), dict(sig="abcd"), dict(version=".."), dict(version="latest"), dict(data=b"\xe9" + bytes(4 * 2**20))):
            self.assertGreaterEqual(self.upload(**kw).status_code, 400, list(kw))
        self.assertEqual(list(self.dir.iterdir()), [])
    def test_update_sends_a_url_the_device_can_fetch_without_logging_in(self):
        self.upload()
        r = self.hub.post("/api/v1/tanks/t1/ota", json={"version": "3.0.1"}, headers=self.h); self.assertEqual(r.status_code, 202, r.text)
        method, path, body = self.sent[-1]
        self.assertEqual((method, path, body["version"], body["size"], body["sig"]), ("POST", "/ota", "3.0.1", len(IMAGE), SIG))
        self.hub.cookies.clear()
        got = self.hub.get(body["url"]); self.assertEqual((got.status_code, got.content), (200, IMAGE))
        self.assertEqual(self.hub.get(body["url"].replace("/fw/3.0.1/", "/fw/3.0.1/wrong")).status_code, 404)
    def test_only_an_older_version_is_forced(self):
        for v in ("3.0.1", "2.9.0", "3.0.10"): self.upload(v)
        self.hub.app.state.hub.conns["t1"].state = {"fw": "3.0.2-sim"}
        clear = lambda: self.hub.app.state.hub.store.q("DELETE FROM ota_status")          # as if the earlier update had finished
        go = lambda v: (clear(), self.push(v))
        go("3.0.10"); self.assertFalse(self.headers)                                  # newer: 10 > 2 as numbers
        for v in ("3.0.1", "2.9.0"): go(v); self.assertEqual(self.headers, {"X-Force": "1"}, v)
    def test_newest_three_and_running_versions_are_kept_unless_forced(self):
        for v in ("2.0.0", "3.0.10", "3.0.2", "3.0.1", "1.0.0"): self.upload(v)
        kept = lambda: {f["version"] for f in self.hub.get("/api/v1/firmware").json()["firmware"] if f["kept"]}
        self.assertEqual(kept(), {"3.0.10", "3.0.2", "3.0.1"})
        self.hub.app.state.hub.conns["t1"].state = {"fw": "1.0.0"}
        self.assertIn("1.0.0", kept())
        rm = lambda v, q="": self.hub.delete(f"/api/v1/firmware/{v}{q}", headers=self.h).status_code
        self.assertEqual((rm("3.0.1"), rm("1.0.0"), rm("2.0.0")), (409, 409, 200))
        self.assertEqual(rm("3.0.1", "?force=true"), 200)                             # a bad upload must still be removable
    def test_notes_and_update_history(self):
        self.hub.post("/api/v1/firmware?version=3.0.1&notes=Fixes+pump", content=IMAGE, headers={**self.h, "X-Firmware-Signature": SIG})
        self.assertEqual(self.hub.get("/api/v1/firmware").json()["firmware"][0]["notes"], "Fixes pump")
        self.hub.post("/api/v1/tanks/t1/ota", json={"version": "3.0.1"}, headers=self.h)
        self.hub.app.state.hub.store.add_event("t1", 7, 1, "2026-12-16T10:00:00Z", "ota_rolled_back", {}, "device")
        h = self.hub.get("/api/v1/firmware/history").json()["history"]
        self.assertEqual([(e["tank"], e["type"]) for e in h], [("One", "ota_rolled_back"), ("One", "ota_ack"), ("One", "ota_started")])
    def test_notes_column_is_added_to_a_database_made_before_it(self):
        import sqlite3
        from app.store import Store
        path = str(self.dir / "old.db"); db = sqlite3.connect(path)
        db.execute("CREATE TABLE firmware(version TEXT PRIMARY KEY, size INTEGER, sha256 TEXT, sig TEXT, token TEXT, created REAL)"); db.commit(); db.close()
        s = Store(path); s.add_firmware("1.0.0", 1, "h", "s", "t", 0.0, "n")
        self.assertEqual(s.firmware("1.0.0")[0]["notes"], "n"); s.db.close()
    def push(self, version="3.0.1"): return self.hub.post("/api/v1/tanks/t1/ota", json={"version": version}, headers=self.h)
    def status(self): return self.hub.get("/api/v1/firmware/status").json()["tanks"]["t1"]
    def running(self, fw): self.hub.app.state.hub.conns["t1"].state = {"fw": fw}
    def test_acknowledged_then_confirmed_by_the_version_the_tank_reports(self):
        self.upload(); self.running("3.0.0"); self.push()
        self.assertEqual((self.status()["state"], self.status()["version"]), ("acknowledged", "3.0.1"))
        self.assertEqual(self.push().status_code, 409)                                  # one update at a time per tank
        self.running("3.0.1"); self.assertEqual(self.status()["state"], "installed")
        types = [e["type"] for e in self.hub.get("/api/v1/firmware/history").json()["history"]]
        self.assertEqual(types, ["ota_confirmed", "ota_ack", "ota_started"])
    def test_refused_and_unreachable_are_told_apart(self):
        self.upload(); self.answer = (409, {"error": {"code": "busy", "message": "already updating"}}); self.push()
        self.assertEqual((self.status()["state"], self.status()["detail"]), ("refused", "already updating"))
        async def gone(*a, **k): raise OSError("down")
        self.hub.app.state.hub.conns["t1"].call = gone; self.push()
        self.assertEqual(self.status()["state"], "no_answer")
    def test_a_refusal_without_a_reason_still_says_something(self):
        self.upload(); self.answer = (404, {"detail": "Not Found"}); self.push()
        self.assertEqual(self.status()["detail"], "its firmware cannot update over the air")
    def test_rolled_back_by_the_tank_or_silent_too_long(self):
        self.upload(); self.running("3.0.0"); self.push()
        st = self.hub.app.state.hub.store
        st.add_event("t1", 9, 1, "2026-12-16T10:00:00Z", "ota_rolled_back", {}, "device")
        self.assertEqual(self.status()["state"], "rolled_back")
        self.push(); d = st.ota_status("t1"); st.set_ota_status("t1", {**d, "sent": d["sent"] - 901})
        self.assertEqual(self.status()["state"], "timed_out")
    def test_unknown_version(self):
        self.assertEqual(self.hub.post("/api/v1/tanks/t1/ota", json={"version": "9.9.9"}, headers=self.h).status_code, 404)

if __name__ == "__main__": unittest.main()
