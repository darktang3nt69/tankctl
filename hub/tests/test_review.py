"""Gaps found in a hub review: restore safety, bad rule params, alerts for rules that stop applying, quiet-hours resolves, login limits."""
import pathlib, sqlite3, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from test_restore import make_hub, RestoreApi
from test_alerts import Engine_, snap
from app.main import create_app

B = 1_700_000_000

class RestoreSafety(RestoreApi):
    def test_restoring_the_oldest_safety_copy_does_not_delete_it_first(self):
        bk = self.db / "backups"
        for i in range(3): (bk / f"before-restore-20200101-00000{i}.db").write_bytes(self.file)
        r = self.b.post("/api/v1/backups/before-restore-20200101-000000.db/restore"); self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue((bk / "before-restore-20200101-000000.db").exists())
    def test_a_revoked_access_token_stays_revoked_after_restore(self):
        tok = self.b.post("/api/v1/auth/tokens", json={"name": "leaky"}).json()["token"]
        mine = self.b.get("/api/v1/backup/download").content
        self.b.delete("/api/v1/auth/tokens/leaky")
        self.assertEqual(self.b.post("/api/v1/restore", content=mine).status_code, 200)
        self.assertEqual(TestClient(self.b.app).get("/api/v1/tanks", headers={"Authorization": f"Bearer {tok}"}).status_code, 401)
    def test_a_backup_with_another_page_size_is_refused_not_a_500(self):
        p = pathlib.Path(self.tmp.name) / "big.db"; p.write_bytes(self.file)
        c = sqlite3.connect(p); c.execute("PRAGMA journal_mode=DELETE"); c.execute("PRAGMA page_size=8192"); c.execute("VACUUM"); c.close()
        self.assertEqual(self.b.post("/api/v1/restore", content=p.read_bytes()).status_code, 422)

class Validation(RestoreApi):
    def test_rule_params_must_be_numbers(self):
        rid = self.a.get("/api/v1/alerts/rules").json()["rules"][0]["id"]
        for bad in ({"max_c": "30"}, {"for_s": "x"}, {"max_c": True}): self.assertEqual(self.a.patch(f"/api/v1/alerts/rules/{rid}", json={"params": bad}).status_code, 422, bad)
    def test_wrong_shaped_bodies_are_422_not_500(self):
        self.assertEqual(self.a.put("/api/v1/settings", json=[]).status_code, 422)
        self.assertEqual(self.a.post("/api/v1/data/prune", json={"days": 10**400}).status_code, 422)
        self.assertEqual(self.a.post("/api/v1/auth/password", json={"old": "pw-of-hub-a-ok", "new": 12345678}).status_code, 422)
    def test_successful_logins_do_not_use_up_the_attempt_limit(self):
        c = TestClient(self.a.app)
        for _ in range(8): self.assertEqual(c.post("/api/v1/auth/login", json={"name": "admin", "password": "pw-of-hub-a-ok"}).status_code, 200)

class Alerts(Engine_):
    def test_disabling_a_firing_rule_clears_its_alert(self):
        rid = self.rule(); self.ev(0, snap(35)); self.ev(30, snap(35)); self.assertEqual(len(self.st.active_alerts()), 1)
        self.st.update_rule(rid, enabled=0); self.ev(60, snap(25)); self.assertEqual(self.st.active_alerts(), [])
    def test_a_per_tank_rule_replaces_a_firing_global_alert(self):
        self.rule(); self.ev(0, snap(35)); self.ev(30, snap(35))
        self.rule(tank_id="tank1", params={"max_c": 40}); self.ev(60, snap(35)); self.assertEqual(self.st.active_alerts(), [])
    def test_resolve_during_quiet_hours_is_still_sent(self):
        self.rule(); self.ev(B, snap(35)); self.ev(B + 30, snap(35))
        self.st.set_settings({"quiet": {"enabled": True, "start": "00:00", "end": "23:59"}})
        self.ev(B + 100, snap(25)); self.assertEqual(self.ev(B + 130, snap(25)), [("resolved", "")])
    def test_alert_never_sent_because_of_quiet_hours_does_not_announce_a_resolve(self):
        self.st.set_settings({"quiet": {"enabled": True, "start": "00:00", "end": "23:59"}})
        self.rule(); self.ev(B, snap(35)); self.ev(B + 30, snap(35)); self.ev(B + 100, snap(25)); self.assertEqual(self.ev(B + 130, snap(25)), [])

if __name__ == "__main__": unittest.main()
