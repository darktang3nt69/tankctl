"""Restore: a backup brings back tanks, settings, alert rules, targets, history and the password."""
import pathlib, sqlite3, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.main import create_app
from app.store import Store

PW = "unit-test-only-pw"

def make_hub(tmp, name, pw=PW):
    d = pathlib.Path(tmp) / name
    c = TestClient(create_app(str(d / "hub.db") if d.mkdir() is None else "", admin_password=pw, backup_dir=d / "backups", tick_s=3600)); c.__enter__()
    r = c.post("/api/v1/auth/login", json={"name": "admin", "password": pw}); c.headers["X-TankCtl-CSRF"] = r.json()["csrf"]
    return c, d

class StoreRestore(unittest.TestCase):
    def setUp(self): self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.d = pathlib.Path(self.tmp.name); self.addCleanup(self.tmp.cleanup)
    def source(self):
        s = Store(str(self.d / "a.db")); s.add_tank("t1", "One", "http://x", "tok"); s.set_settings({"retention_days": 90}); s.add_target("n", "ntfy", {"topic": "x"}); s.set_user("admin", "h")
        s.add_sample("t1", 1_700_000_000, 25.0, 100.0, 0); return s.backup(self.d / "b", "20261215")
    def test_round_trip_brings_everything_back(self):
        b = Store(str(self.d / "b.db")); b.add_tank("other", "Other", "http://y", "t"); b.set_user("admin", "h")
        b.restore(self.source())
        self.assertEqual([t["id"] for t in b.tanks()], ["t1"]); self.assertEqual(b.get_settings()["retention_days"], 90)
        self.assertEqual(len(b.targets()), 1); self.assertEqual(len(b.samples("t1")), 1)
    def test_rejects_things_that_are_not_a_hub_backup(self):
        junk = self.d / "junk.db"; junk.write_bytes(b"not a database at all")
        empty = self.d / "empty.db"; sqlite3.connect(empty).execute("CREATE TABLE x(a)").connection.commit()
        nouser = Store(str(self.d / "nu.db")); nouser.add_tank("t1", "One", "http://x", "t")
        b = Store(str(self.d / "b.db")); b.add_tank("keep", "Keep", "http://y", "t")
        for f, why in ((junk, "not a database"), (empty, "missing"), (self.d / "nu.db", "no user")):
            with self.assertRaises(ValueError, msg=why): b.restore(f)
        self.assertEqual([t["id"] for t in b.tanks()], ["keep"])                      # a refused restore changes nothing
    def test_an_older_backup_without_settings_still_restores(self):
        a = self.d / "old.db"; s = Store(str(a)); s.set_user("admin", "h"); s.db.execute("DROP TABLE settings"); s.db.commit()
        b = Store(str(self.d / "b.db")); b.restore(a); self.assertEqual(b.get_settings()["retention_days"], 0)

class RestoreApi(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.addCleanup(self.tmp.cleanup)
        self.a, self.da = make_hub(self.tmp.name, "a", "pw-of-hub-a-ok"); self.b, self.db = make_hub(self.tmp.name, "b", "pw-of-hub-b-ok")
        self.addCleanup(self.a.__exit__, None, None, None); self.addCleanup(self.b.__exit__, None, None, None)
        self.a.post("/api/v1/tanks", json={"id": "tank1", "name": "From A", "address": "http://127.0.0.1:9", "token": "t"})
        self.a.put("/api/v1/settings", json={"retention_days": 90})
        self.file = self.a.get("/api/v1/backup/download").content
    def test_upload_restores_tanks_settings_and_password(self):
        r = self.b.post("/api/v1/restore", content=self.file, headers={"Content-Type": "application/octet-stream"}); self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.b.get("/api/v1/tanks").status_code, 401)                # old sessions are gone: sign in again
        c = TestClient(self.b.app); self.assertEqual(c.post("/api/v1/auth/login", json={"name": "admin", "password": "pw-of-hub-b-ok"}).status_code, 401)
        r = c.post("/api/v1/auth/login", json={"name": "admin", "password": "pw-of-hub-a-ok"}); self.assertEqual(r.status_code, 200)
        c.headers["X-TankCtl-CSRF"] = r.json()["csrf"]
        self.assertEqual([t["id"] for t in c.get("/api/v1/tanks").json()["tanks"]], ["tank1"]); self.assertEqual(c.get("/api/v1/settings").json()["retention_days"], 90)
    def test_current_data_is_kept_as_a_safety_copy_first(self):
        self.b.post("/api/v1/tanks", json={"id": "mine", "name": "Mine", "address": "http://127.0.0.1:9", "token": "t"})
        self.b.post("/api/v1/restore", content=self.file)
        keep = list((self.db / "backups").glob("before-restore-*.db")); self.assertEqual(len(keep), 1)
        self.assertEqual([t["id"] for t in Store(str(keep[0])).tanks()], ["mine"])
    def test_garbage_is_refused_and_nothing_changes(self):
        self.b.post("/api/v1/tanks", json={"id": "mine", "name": "Mine", "address": "http://127.0.0.1:9", "token": "t"})
        r = self.b.post("/api/v1/restore", content=b"definitely not sqlite"); self.assertEqual(r.status_code, 422)
        self.assertEqual([t["id"] for t in self.b.get("/api/v1/tanks").json()["tanks"]], ["mine"])
    def test_list_and_restore_an_automatic_backup(self):
        name = self.a.get("/api/v1/backups").json()["backups"][0]["name"]; self.assertRegex(name, r"^hub-\d{8}\.db$")
        self.assertEqual(self.b.post("/api/v1/backups/hub-19990101.db/restore").status_code, 404)
        (self.db / "backups" / name).write_bytes(self.file)
        self.assertEqual(self.b.post(f"/api/v1/backups/{name}/restore").status_code, 200)
    def test_backup_names_cannot_reach_other_files(self):
        for bad in ("..%2Fhub.db", "hub.db", "hub-1.db"): self.assertIn(self.b.post(f"/api/v1/backups/{bad}/restore").status_code, (404, 422))

if __name__ == "__main__": unittest.main()
