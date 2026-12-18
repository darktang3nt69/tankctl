"""Per-tank settings: sparse overrides on top of the global ones (quiet hours, reminders, retention, where alerts go, snooze)."""
import asyncio, os, pathlib, sys, tempfile, time, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.alerts.engine import Engine
from app.main import create_app
from app.notify import Notifier
from app.settings import problems
from app.store import Store
from test_alerts import snap
from test_settings import at, Q

os.environ["TZ"] = "Asia/Kolkata"; time.tzset() if hasattr(time, "tzset") else None


class Store_(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:")
        for t in ("t1", "t2"): self.st.add_tank(t, t.upper(), "http://x", "tok")

    def test_override_wins_and_others_stay_global(self):
        self.st.set_settings({"remind_after_min": 30})
        self.st.set_tank_settings("t1", {"quiet": Q, "retention_days": 90})
        s = self.st.settings_for("t1")
        self.assertEqual((s["quiet"], s["retention_days"], s["remind_after_min"]), (Q, 90, 30))
        self.assertFalse(self.st.settings_for("t2")["quiet"]["enabled"])

    def test_none_resets_one_key_and_unknown_tank_is_global(self):
        self.st.set_tank_settings("t1", {"retention_days": 90, "remind_after_min": 5})
        self.st.set_tank_settings("t1", {"retention_days": None})
        self.assertEqual(self.st.tank_overrides("t1"), {"remind_after_min": 5})
        self.assertEqual(self.st.settings_for("nope")["retention_days"], 0)

    def test_defaults_for_the_extra_keys(self):
        s = self.st.settings_for("t1"); self.assertEqual((s["notify_targets"], s["snooze_until"]), (None, 0))

    def test_removing_a_tank_removes_its_overrides_and_rules(self):
        self.st.set_tank_settings("t1", {"retention_days": 90})
        mine = self.st.add_rule("own", "temp_range", "t1", {}); other = self.st.add_rule("g", "temp_range", None, {})
        self.st.del_tank("t1")
        self.assertEqual(self.st.tank_overrides("t1"), {}); self.assertEqual([r["id"] for r in self.st.rules()], [other]); self.assertNotIn(mine, [r["id"] for r in self.st.rules()])

    def test_prune_by_tank_and_skip(self):
        for t in ("t1", "t2"):
            for ts in (100, 200): self.st.q("INSERT INTO samples VALUES(?,?,?,?,?)", (t, ts, 20.0, 1.0, 0))
        self.assertEqual(self.st.prune_samples(150, tank_id="t1"), 1)
        self.assertEqual(self.st.prune_samples(150, skip=("t2",)), 0)            # t1 was done, t2 is skipped
        self.assertEqual(self.st.prune_samples(150), 1)

    def test_retention_overrides_lists_only_tanks_that_set_it(self):
        self.st.set_tank_settings("t1", {"retention_days": 30}); self.st.set_tank_settings("t2", {"remind_after_min": 5})
        self.assertEqual(self.st.retention_overrides(), {"t1": 30})


class Validation(unittest.TestCase):
    def test_tank_keys(self):
        self.assertEqual(problems({"quiet": Q, "remind_after_min": 0, "retention_days": 90, "notify_targets": [1, 2], "snooze_hours": 4}, tank=True), [])
        self.assertEqual(problems({"notify_targets": []}, tank=True), [])                             # nowhere: this tank is silent
        self.assertEqual(problems({"retention_days": None, "quiet": None, "notify_targets": None, "snooze_hours": None, "remind_after_min": None}, tank=True), [])
        self.assertEqual(sorted(problems({"snooze_hours": 169, "notify_targets": ["a"]}, tank=True)), ["notify_targets", "snooze_hours"])
        self.assertEqual(problems({"snooze_hours": -1}, tank=True), ["snooze_hours"]); self.assertEqual(problems({"snooze_hours": True}, tank=True), ["snooze_hours"])
        self.assertEqual(problems({"notify_targets": [True]}, tank=True), ["notify_targets"])

    def test_global_settings_do_not_take_tank_only_keys(self):
        self.assertEqual(sorted(problems({"snooze_hours": 1, "notify_targets": []})), ["notify_targets", "snooze_hours"])


class Engine_(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:"); self.eng = Engine(self.st)
        for t in ("t1", "t2"): self.st.add_tank(t, t.upper(), "http://x", "tok")
    def rule(self, sev="warning", tank=None, enabled=True):
        rid = self.st.add_rule("r", "temp_range", tank, {"min_c": 20, "max_c": 30, "for_s": 0, "resolve_s": 0}, sev, 600)
        if not enabled: self.st.update_rule(rid, enabled=False)
        return rid
    def kinds(self, tank, t, temp=35.0): return [n["kind"] for n in self.eng.evaluate(tank, snap(temp), t)]

    def test_quiet_hours_per_tank(self):
        self.rule(); self.st.set_tank_settings("t1", {"quiet": Q})
        self.assertEqual(self.kinds("t1", at(23)), []); self.assertEqual(self.kinds("t2", at(23)), ["firing"])

    def test_quiet_hours_off_for_one_tank_when_global_is_on(self):
        self.rule(); self.st.set_settings({"quiet": Q}); self.st.set_tank_settings("t2", {"quiet": {**Q, "enabled": False}})
        self.assertEqual(self.kinds("t1", at(23)), []); self.assertEqual(self.kinds("t2", at(23)), ["firing"])

    def test_reminder_interval_per_tank(self):
        self.rule(); self.st.set_tank_settings("t1", {"remind_after_min": 1})
        self.kinds("t1", at(12)); self.kinds("t2", at(12))
        self.assertEqual(self.kinds("t1", at(12) + 61), ["renotify"]); self.assertEqual(self.kinds("t2", at(12) + 61), [])

    def test_disabled_tank_rule_silences_the_global_rule_for_that_tank_only(self):
        self.rule(); self.rule(tank="t1", enabled=False)
        self.assertEqual(self.kinds("t1", 0), []); self.assertEqual(self.kinds("t2", 0), ["firing"])

    def test_disabling_the_tank_rule_clears_an_alert_that_was_firing(self):
        g = self.rule(); self.assertEqual(self.kinds("t1", 0), ["firing"])
        own = self.rule(tank="t1", enabled=False)
        self.kinds("t1", 10); self.assertEqual(self.st.active_alerts(), [])

    def test_snooze_holds_critical_too_but_the_alert_stays_visible(self):
        self.rule("critical"); now = at(12); self.st.set_tank_settings("t1", {"snooze_until": now + 3600})
        self.assertEqual(self.kinds("t1", now), []); self.assertEqual([a["tank_id"] for a in self.st.active_alerts()], ["t1"])
        self.assertEqual(self.kinds("t2", now), ["firing"])

    def test_when_snooze_ends_one_message_goes_out_if_still_wrong(self):
        self.rule("critical"); now = at(12); self.st.set_tank_settings("t1", {"snooze_until": now + 3600})
        self.kinds("t1", now); self.assertEqual(self.kinds("t1", now + 3599), [])
        self.assertEqual(self.kinds("t1", now + 3601), ["renotify"]); self.assertEqual(self.kinds("t1", now + 3602), [])

    def test_a_problem_that_clears_during_snooze_is_not_announced(self):
        self.rule("critical"); now = at(12)
        self.kinds("t1", now)                                                    # announced before the snooze
        self.st.set_tank_settings("t1", {"snooze_until": now + 3600})
        self.assertEqual(self.kinds("t1", now + 10, temp=25.0), [])


class Routing(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:"); self.st.add_tank("t1", "T1", "http://x", "tok")
        self.a = self.st.add_target("a", "ntfy", {"topic": "x"}); self.b = self.st.add_target("b", "ntfy", {"topic": "y"})
        self.n = Notifier(self.st); self.sent = []
        async def send(t, n, now=None): self.sent.append(t["id"])
        self.n.send = send
    def go(self, rule_targets=None, tank="t1"):
        self.sent.clear(); asyncio.run(self.n.dispatch({"tank_id": tank, "rule": {"notify_targets": rule_targets}}))
        return sorted(self.sent)

    def test_everyone_by_default(self): self.assertEqual(self.go(), [self.a, self.b])
    def test_tank_targets_narrow_it(self):
        self.st.set_tank_settings("t1", {"notify_targets": [self.b]}); self.assertEqual(self.go(), [self.b])
    def test_the_rules_own_targets_win_over_the_tank(self):
        self.st.set_tank_settings("t1", {"notify_targets": [self.b]}); self.assertEqual(self.go([self.a]), [self.a])
    def test_empty_list_means_this_tank_is_silent(self):
        self.st.set_tank_settings("t1", {"notify_targets": []}); self.assertEqual(self.go(), [])
    def test_other_tanks_are_not_affected(self):
        self.st.add_tank("t2", "T2", "http://x", "tok"); self.st.set_tank_settings("t1", {"notify_targets": [self.b]}); self.assertEqual(self.go(tank="t2"), [self.a, self.b])


class Api(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.addCleanup(self.tmp.cleanup)
        self.hub = TestClient(create_app(str(pathlib.Path(self.tmp.name) / "hub.db"), admin_password="unit-test-only-pw", backup_dir=pathlib.Path(self.tmp.name) / "b", tick_s=3600)); self.hub.__enter__()
        self.addCleanup(self.hub.__exit__, None, None, None)
        r = self.hub.post("/api/v1/auth/login", json={"name": "admin", "password": "unit-test-only-pw"}); self.hub.headers["X-TankCtl-CSRF"] = r.json()["csrf"]
        self.st = self.hub.app.state.hub.store; self.st.add_tank("t1", "T1", "http://x", "tok")
        self.url = "/api/v1/tanks/t1/settings"

    def test_get_shows_global_overrides_and_the_effective_value(self):
        self.st.set_settings({"remind_after_min": 30}); self.st.set_tank_settings("t1", {"retention_days": 90})
        d = self.hub.get(self.url).json()
        self.assertEqual(d["overrides"], {"retention_days": 90}); self.assertEqual(d["global"]["remind_after_min"], 30)
        self.assertEqual((d["effective"]["retention_days"], d["effective"]["remind_after_min"]), (90, 30)); self.assertEqual(d["snooze_until"], 0)

    def test_put_sets_and_null_resets(self):
        r = self.hub.put(self.url, json={"quiet": Q, "remind_after_min": 5}); self.assertEqual(r.status_code, 200); self.assertEqual(r.json()["overrides"], {"quiet": Q, "remind_after_min": 5})
        r = self.hub.put(self.url, json={"quiet": None}); self.assertEqual(r.json()["overrides"], {"remind_after_min": 5})
        self.assertEqual(self.hub.delete(self.url).json()["overrides"], {})

    def test_snooze_hours_becomes_an_end_time_and_zero_cancels(self):
        t0 = time.time(); d = self.hub.put(self.url, json={"snooze_hours": 2}).json()
        self.assertTrue(t0 + 7200 - 5 <= d["snooze_until"] <= t0 + 7200 + 5); self.assertNotIn("snooze_hours", d["overrides"])
        self.assertEqual(self.hub.put(self.url, json={"snooze_hours": 0}).json()["snooze_until"], 0)

    def test_rejects_bad_values_and_unknown_targets_and_unknown_tank(self):
        r = self.hub.put(self.url, json={"snooze_hours": 500}); self.assertEqual((r.status_code, r.json()["error"]["details"]["fields"]), (422, ["snooze_hours"]))
        r = self.hub.put(self.url, json={"notify_targets": [999]}); self.assertEqual((r.status_code, r.json()["error"]["details"]["fields"]), (422, ["notify_targets"]))
        r = self.hub.put(self.url, json={"nope": 1}); self.assertEqual(r.status_code, 422)
        r = self.hub.put(self.url, content=b"[1]", headers={"content-type": "application/json"}); self.assertEqual(r.status_code, 422)
        self.assertEqual(self.hub.get("/api/v1/tanks/zz/settings").status_code, 404); self.assertEqual(self.hub.put("/api/v1/tanks/zz/settings", json={}).status_code, 404)
        self.assertEqual(self.st.tank_overrides("t1"), {})

    def test_known_target_is_accepted(self):
        tid = self.st.add_target("n", "ntfy", {"topic": "x"})
        self.assertEqual(self.hub.put(self.url, json={"notify_targets": [tid]}).json()["overrides"], {"notify_targets": [tid]})

    def test_a_tank_rule_can_start_switched_off(self):
        r = self.hub.post("/api/v1/alerts/rules", json={"name": "Water temperature", "type": "temp_range", "tank_id": "t1", "enabled": False}); self.assertEqual(r.status_code, 201)
        mine = [x for x in self.hub.get("/api/v1/alerts/rules").json()["rules"] if x["tank_id"] == "t1"]; self.assertEqual([x["enabled"] for x in mine], [False])

    def test_one_rule_of_a_type_per_tank_and_the_tank_must_exist(self):
        b = {"name": "w", "type": "temp_range", "tank_id": "t1"}
        self.assertEqual(self.hub.post("/api/v1/alerts/rules", json=b).status_code, 201); self.assertEqual(self.hub.post("/api/v1/alerts/rules", json=b).status_code, 409)
        self.assertEqual(self.hub.post("/api/v1/alerts/rules", json={**b, "tank_id": "zz"}).status_code, 422)
        self.assertEqual(self.hub.post("/api/v1/alerts/rules", json={**b, "tank_id": None}).status_code, 201)            # a global rule is a different thing

    def test_needs_a_signed_in_user(self):
        anon = TestClient(self.hub.app); self.assertEqual(anon.get(self.url).status_code, 401); self.assertEqual(anon.put(self.url, json={}).status_code, 401)

    def test_old_backups_without_the_table_still_open(self):
        p = pathlib.Path(self.tmp.name) / "old.db"; s = Store(str(p)); s.db.execute("DROP TABLE tank_settings"); s.db.commit(); s.db.close()
        s2 = Store(str(p)); self.assertEqual(s2.tank_overrides("t1"), {})


if __name__ == "__main__": unittest.main()
