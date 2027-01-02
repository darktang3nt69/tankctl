"""Feed button, maintenance window and its reminder, against the simulated device (real C++ core)."""
import pathlib, sys, unittest
from datetime import datetime, timezone
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent)]
import test_hub as T
from app.care import due

class Care(unittest.TestCase):
    setUp, simpost, simget, add, status, online, put = T.Hub.setUp, T.Hub.simpost, T.Hub.simget, T.Hub.add, T.Hub.status, T.Hub.online, T.Hub.put
    def ready(self):
        self.online(); self.assertEqual(self.put(T.doc()).json()["state"], "applied")
    def pump(self): return self.simget("/api/v1/state")["relays"]["pump"]
    def care(self): return self.hub.get("/api/v1/tanks/tank1/care").json()
    def post(self, what, **body): return self.hub.post(f"/api/v1/tanks/tank1/care/{what}", json=body)
    def test_defaults_and_settings(self):
        self.ready(); c = self.care()
        self.assertEqual((c["feed"], c["maintenance"], c["active"]), ({"relays": ["pump"], "minutes": 10}, {"relays": ["pump"], "minutes": 60, "schedule": None}, None))
        new = {"feed": {"relays": ["pump"], "minutes": 5}, "maintenance": {"relays": ["pump", "light"], "minutes": 30, "schedule": {"days": 64, "time": "10:00", "every_weeks": 2, "utc_offset_min": 330}}}
        self.assertEqual(self.hub.put("/api/v1/tanks/tank1/care", json=new).status_code, 200)
        self.assertEqual(self.care()["maintenance"]["schedule"]["every_weeks"], 2)
        for bad in ({**new, "feed": {"relays": [], "minutes": 5}}, {**new, "feed": {"relays": ["pump"], "minutes": 0}}, {**new, "feed": {"relays": ["pump"], "minutes": 61}},
                    {**new, "maintenance": {**new["maintenance"], "schedule": {"days": 0, "time": "10:00", "every_weeks": 1, "utc_offset_min": 0}}},
                    {**new, "maintenance": {**new["maintenance"], "schedule": {"days": 1, "time": "25:00", "every_weeks": 1, "utc_offset_min": 0}}}, {"feed": 5}):
            self.assertEqual(self.hub.put("/api/v1/tanks/tank1/care", json=bad).status_code, 422, bad)
    def test_feed_switches_the_pump_off_with_a_device_side_timer_and_stop_restores_it(self):
        self.ready(); r = self.post("start", kind="feed"); self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual((self.pump()["on"], self.pump()["override"]["ttl_s"]), (False, 600))                  # the device itself will switch it back
        self.assertEqual(self.care()["active"]["kind"], "feed")
        self.assertEqual(self.post("start", kind="maintenance").status_code, 409)
        self.assertEqual(self.post("stop").status_code, 200)
        self.assertEqual((self.pump()["on"], self.care()["active"]), (True, None))
    def test_feeding_drops_food_when_there_is_a_feeder(self):
        self.ready(); d = T.doc(); d["rev"] = 2; d["feeder"] = {"gpio": 25, "angle": 90, "portions": 2}
        self.assertEqual(self.put(d).json()["state"], "applied")
        self.assertEqual(self.post("start", kind="feed").json()["active"]["fed"], True)
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/feeder").status_code, 200)
    def test_nothing_feeds_during_maintenance(self):
        self.ready(); d = T.doc(); d["rev"] = 2; d["feeder"] = {"gpio": 25, "start": 10, "angle": 90, "portions": 2}
        self.assertEqual(self.put(d).json()["state"], "applied")
        self.assertEqual(self.post("start", kind="maintenance").status_code, 200)
        self.assertEqual(self.post("start", kind="feed").status_code, 409)
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/feeder").status_code, 409)
        servo = {"type": "feeder", "gpio": 25, "start": 0, "angle": 45, "portions": 1}
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/pintest", json=servo).status_code, 409)
    def test_pins_can_be_tried_before_anything_is_saved(self):
        self.online()
        relay = {"type": "relay", "gpio": 26, "coil_active": "LOW", "contact": "NO"}
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/pintest", json=relay).status_code, 200)
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/pintest", json={**relay, "gpio": 6}).status_code, 422)
        self.assertEqual(self.put(T.doc()).json()["state"], "applied")
        used = self.simget("/api/v1/state") and T.doc()["relays"][0]["gpio"]
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/pintest", json={**relay, "gpio": used}).status_code, 409)
    def test_no_feeder_no_complaint_and_no_sensors_no_readings(self):
        self.ready(); self.assertIsNone(self.post("start", kind="feed").json()["active"]["fed"])
        self.assertEqual(self.hub.post("/api/v1/tanks/tank1/feeder").status_code, 404)
        d = T.doc(); d["rev"] = 2; d["sensors"] = []
        self.assertEqual(self.put(d).json()["state"], "applied")
        self.assertEqual(self.simget("/api/v1/state")["sensors"], {})
    def test_a_fitted_tds_sensor_is_reported(self):
        self.ready(); d = T.doc(); d["rev"] = 2; d["sensors"].append({"id": "tds", "kind": "tds_adc", "gpio": 34})
        self.assertEqual(self.put(d).json()["state"], "applied")
        self.assertEqual(sorted(self.simget("/api/v1/state")["sensors"]), ["tds", "water_temp"])
    def test_a_reading_with_one_sensor_is_stored(self):
        self.ready(); c = self.hub.app.state.hub.conns["tank1"]; c.state = {"sensors": {}}
        self.hub.portal.call(c.on_frame, {"type": "sample", "ts": "2030-01-01T00:00:00Z", "data": {"tds": {"v": 200, "valid": True}}})
        self.assertEqual(list(c.state["sensors"]), ["tds"])
    def test_one_reading_a_minute_is_stored_the_mean_of_the_good_ones(self):
        self.ready(); hub = self.hub.app.state.hub; c = hub.conns["tank1"]
        for at, v, ok in (("00:05", 24.0, True), ("00:15", 26.0, True), ("00:25", 99.0, False), ("01:05", 30.0, True)):
            self.hub.portal.call(c.on_frame, {"type": "sample", "ts": f"2026-01-01T00:{at}Z", "data": {"water_temp": {"v": v, "valid": ok}}})
        t0 = int(datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp()); rows = lambda: [(r["ts"] - t0, r["water_temp"], r["flags"]) for r in hub.store.samples("tank1", t0, t0 + 300)]
        self.assertEqual(rows(), [(0, 25.0, 0)])                     # the running minute waits
        self.hub.portal.call(c.stop)
        self.assertEqual(rows(), [(0, 25.0, 0), (60, 30.0, 0)])      # and is not lost when the hub stops
    def test_maintenance_done_is_noted_and_warnings_are_held_meanwhile(self):
        self.ready(); self.assertEqual(self.post("start", kind="maintenance").status_code, 200)
        engine = self.hub.app.state.hub.engine
        self.assertIn("tank1", engine.maint)
        self.post("stop"); self.assertNotIn("tank1", engine.maint)
        notes = self.hub.get("/api/v1/tanks/tank1/events?type=note").json()["events"]
        self.assertEqual(notes[0]["data"]["kind"], "maintenance")
    def test_unknown_relay_changes_nothing(self):
        self.ready()
        self.hub.put("/api/v1/tanks/tank1/care", json={"feed": {"relays": ["pump", "heater"], "minutes": 5}, "maintenance": self.care()["maintenance"]})
        self.assertGreaterEqual(self.post("start", kind="feed").status_code, 400)
        self.assertEqual((self.pump()["on"], self.care()["active"]), (True, None))

class Due(unittest.TestCase):
    def at(self, day, hh, mm=0): return datetime(2026, 12, day, hh, mm, tzinfo=timezone.utc).timestamp()     # 2026-12-20 is a Sunday
    S = {"days": 64, "time": "10:00", "every_weeks": 1, "utc_offset_min": 330, "since": datetime(2026, 12, 16, tzinfo=timezone.utc).timestamp()}
    def test_fires_on_the_day_after_the_local_time_once(self):
        self.assertIsNone(due(self.S, self.at(20, 4, 29), None))                   # 09:59 local
        self.assertEqual(due(self.S, self.at(20, 4, 31), None), "2026-12-20")
        self.assertIsNone(due(self.S, self.at(20, 4, 40), "2026-12-20"))
        self.assertIsNone(due(self.S, self.at(19, 4, 31), None))                   # Saturday
        self.assertIsNone(due(self.S, self.at(20, 12, 0), None))                   # hours late: skip, do not nag at night
    def test_every_second_week(self):
        s = {**self.S, "every_weeks": 2}
        self.assertEqual([bool(due(s, self.at(d, 4, 31), None)) for d in (20, 27)], [True, False])

if __name__ == "__main__": unittest.main()
