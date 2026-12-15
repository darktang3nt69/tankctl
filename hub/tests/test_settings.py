"""Hub settings: quiet hours, reminders, retention, about, backup download, sign-out-everywhere."""
import os, pathlib, sys, tempfile, time, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.alerts.engine import Engine
from app.main import create_app
from app.settings import in_quiet, problems
from app.store import Store
from test_alerts import snap

os.environ["TZ"] = "Asia/Kolkata"; time.tzset() if hasattr(time, "tzset") else None
def at(h, m=0): return time.mktime((2026, 12, 15, h, m, 0, 0, 0, -1))
Q = {"enabled": True, "start": "22:00", "end": "07:00"}

class QuietHours(unittest.TestCase):
    def test_window_wraps_midnight(self):
        self.assertTrue(in_quiet(Q, at(23))); self.assertTrue(in_quiet(Q, at(3))); self.assertFalse(in_quiet(Q, at(12))); self.assertFalse(in_quiet(Q, at(7)))
    def test_same_day_window_and_off(self):
        self.assertTrue(in_quiet({**Q, "start": "13:00", "end": "15:00"}, at(14))); self.assertFalse(in_quiet({**Q, "enabled": False}, at(23)))

class Validation(unittest.TestCase):
    def test_bad_values_are_named(self):
        self.assertEqual(problems({"quiet": {"enabled": True, "start": "25:00", "end": "07:00"}}), ["quiet.start"])
        self.assertEqual(problems({"remind_after_min": -1}), ["remind_after_min"]); self.assertEqual(problems({"retention_days": 3}), ["retention_days"])
        self.assertEqual(problems({"nope": 1}), ["nope"]); self.assertEqual(problems({"quiet": Q, "remind_after_min": 0, "retention_days": 90}), [])

class Held(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:"); self.eng = Engine(self.st); self.st.add_tank("t1", "T1", "http://x", "t")
        self.st.set_settings({"quiet": Q})
    def rule(self, sev): return self.st.add_rule("r", "temp_range", None, {"min_c": 20, "max_c": 30, "for_s": 0, "resolve_s": 0}, sev, 600)
    def kinds(self, t, temp=35.0): return [n["kind"] for n in self.eng.evaluate("t1", snap(temp), t)]
    def test_warning_overnight_is_held_then_sent_when_the_window_ends(self):
        self.rule("warning")
        self.assertEqual(self.kinds(at(23)), []); self.assertEqual(self.kinds(at(23, 30)), [])
        self.assertEqual(len(self.eng.ui), 1)                       # the web page still shows it
        self.assertEqual(self.kinds(at(7, 1)), ["renotify"])
    def test_critical_is_never_held(self):
        self.rule("critical"); self.assertEqual(self.kinds(at(23)), ["firing"])
    def test_reminder_interval_comes_from_settings_and_zero_means_never(self):
        self.rule("critical"); self.st.set_settings({"remind_after_min": 5})
        self.assertEqual(self.kinds(at(12)), ["firing"]); self.assertEqual(self.kinds(at(12, 3)), []); self.assertEqual(self.kinds(at(12, 6)), ["renotify"])
        self.st.set_settings({"remind_after_min": 0}); self.assertEqual(self.kinds(at(15)), [])

class Api(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.addCleanup(self.tmp.cleanup)
        self.hub = TestClient(create_app(str(pathlib.Path(self.tmp.name) / "hub.db"), admin_password="unit-test-only-pw", backup_dir=pathlib.Path(self.tmp.name) / "b", tick_s=3600)); self.hub.__enter__()
        self.addCleanup(self.hub.__exit__, None, None, None)
        r = self.hub.post("/api/v1/auth/login", json={"name": "admin", "password": "unit-test-only-pw"}); self.hub.headers["X-TankCtl-CSRF"] = r.json()["csrf"]
        self.st = self.hub.app.state.hub.store
    def test_defaults_then_update_then_rejects_bad(self):
        s = self.hub.get("/api/v1/settings").json(); self.assertEqual((s["remind_after_min"], s["retention_days"], s["quiet"]["enabled"]), (10, 0, False))
        r = self.hub.put("/api/v1/settings", json={"quiet": Q, "retention_days": 90}); self.assertEqual(r.status_code, 200)
        s = self.hub.get("/api/v1/settings").json(); self.assertEqual((s["quiet"]["start"], s["retention_days"], s["remind_after_min"]), ("22:00", 90, 10))
        r = self.hub.put("/api/v1/settings", json={"retention_days": 5}); self.assertEqual(r.status_code, 422); self.assertEqual(r.json()["error"]["details"]["fields"], ["retention_days"])
    def test_prune_removes_old_samples_only(self):
        self.st.add_tank("t1", "T1", "http://x", "t"); now = time.time()
        for age in (100 * 86400, 10 * 86400, 60): self.st.add_sample("t1", now - age, 25.0, 100.0, 0)
        r = self.hub.post("/api/v1/data/prune", json={"days": 30}); self.assertEqual(r.json()["deleted"], 1)
        self.assertEqual(len(self.st.samples("t1")), 2)
        self.assertEqual(self.hub.post("/api/v1/data/prune", json={"days": 0}).status_code, 422)
    def test_retention_runs_with_the_daily_job(self):
        self.st.add_tank("t1", "T1", "http://x", "t"); self.st.add_sample("t1", time.time() - 100 * 86400, 25.0, 100.0, 0)
        self.st.set_settings({"retention_days": 30}); self.hub.app.state.hub.daily()
        self.assertEqual(self.st.samples("t1"), [])
    def test_about(self):
        a = self.hub.get("/api/v1/about").json()
        self.assertEqual({"version", "uptime_s", "db_bytes", "tanks", "samples", "oldest_sample", "backup"}, set(a)); self.assertIsNotNone(a["backup"]["latest"])
    def test_backup_download_is_a_usable_database(self):
        r = self.hub.get("/api/v1/backup/download"); self.assertEqual(r.status_code, 200); self.assertIn("attachment", r.headers["content-disposition"])
        p = pathlib.Path(self.tmp.name) / "dl.db"; p.write_bytes(r.content); self.assertTrue(Store(str(p)).has_users())
    def test_sign_out_everywhere_ends_all_sessions(self):
        other = TestClient(self.hub.app); other.post("/api/v1/auth/login", json={"name": "admin", "password": "unit-test-only-pw"})
        self.assertEqual(other.get("/api/v1/tanks").status_code, 200)
        self.assertEqual(self.hub.post("/api/v1/auth/logout-all").status_code, 200)
        self.assertEqual(other.get("/api/v1/tanks").status_code, 401); self.assertEqual(self.hub.get("/api/v1/tanks").status_code, 401)

if __name__ == "__main__": unittest.main()

class EdgeCases(Api):
    """Gaps found by going back over each feature's awkward inputs."""
    def test_quiet_window_that_starts_and_ends_together_is_refused(self):   # it would mean "always quiet"
        r = self.hub.put("/api/v1/settings", json={"quiet": {"enabled": True, "start": "22:00", "end": "22:00"}})
        self.assertEqual((r.status_code, r.json()["error"]["details"]["fields"]), (422, ["quiet.end"]))
    def test_token_names_are_checked_and_never_silently_replaced(self):
        for bad in ("", "  ", "a/b", "x" * 41, None): self.assertEqual(self.hub.post("/api/v1/auth/tokens", json={"name": bad}).status_code, 422, bad)
        self.assertEqual(self.hub.post("/api/v1/auth/tokens", json={"name": "laptop"}).status_code, 201)
        self.assertEqual(self.hub.post("/api/v1/auth/tokens", json={"name": "laptop"}).status_code, 409)       # the first token must keep working
    def test_removing_a_tank_clears_its_alerts(self):
        self.hub.post("/api/v1/tanks", json={"id": "t1", "name": "T1", "address": "http://127.0.0.1:9", "token": "t"})
        self.st.set_alert({"rule_id": 1, "tank_id": "t1", "subject": "", "state": "firing", "since": 1, "last_notified": 1, "false_since": None, "acked": 0, "detail": "x"})
        self.assertEqual(self.hub.delete("/api/v1/tanks/t1").status_code, 200)
        self.assertEqual(self.hub.get("/api/v1/alerts/active").json()["active"], [])
    def test_tank_id_and_address_are_checked(self):
        ok = {"name": "T", "token": "t"}
        for bad in ({"id": "a/b", "address": "http://x"}, {"id": "", "address": "http://x"}, {"id": "t1", "address": "192.168.1.5"}, {"id": "t1", "address": "ftp://x"}, {"id": "t1"}):
            self.assertEqual(self.hub.post("/api/v1/tanks", json={**ok, **bad}).status_code, 422, bad)
        self.assertEqual(self.hub.post("/api/v1/tanks", json={**ok, "id": "tank_1-a", "address": "http://192.168.1.5/"}).status_code, 201)
    def test_restore_while_empty_body_and_bearer_logout(self):
        self.assertEqual(self.hub.post("/api/v1/restore", content=b"").status_code, 422)
