"""Automatic feeding: the hub feeds at the set times, once, and never late by hours."""
import copy, pathlib, sys, time, unittest
from datetime import datetime, timezone
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent)]
import test_hub as T

def feeder_doc():
    d = copy.deepcopy(T.BASE); d["feeder"] = {"gpio": 25, "angle": 60, "portions": 1}; return d

class FeedTimes(unittest.TestCase):
    simpost, simget, add, status, online, put = T.Hub.simpost, T.Hub.simget, T.Hub.add, T.Hub.status, T.Hub.online, T.Hub.put
    def setUp(self):
        T.Hub.setUp(self); self.online()
        self.assertEqual(self.put(feeder_doc()).status_code, 200)
        T.wait(lambda: self.sim.app.state.device.nvs and self.sim.app.state.device.nvs["doc"].get("feeder"), "feeder config")
        self.slot = (int(time.time()) // 60 + 3) * 60
        self.hhmm = datetime.fromtimestamp(self.slot, timezone.utc).strftime("%H:%M")
    def save(self, **feed):
        care = self.hub.get("/api/v1/tanks/tank1/care").json()
        care["feed"].update(feed)
        return self.hub.put("/api/v1/tanks/tank1/care", json={"feed": care["feed"], "maintenance": care["maintenance"]})
    def tick(self, now):
        self.hub.portal.call(self.hub.app.state.hub.care_tick, now); time.sleep(0.4)
    def count(self, type):
        return self.hub.app.state.hub.store.q("SELECT COUNT(*) n FROM events WHERE tank_id='tank1' AND type=?", (type,))[0]["n"]

    def test_feeds_once_at_the_set_time(self):
        self.assertEqual(self.save(times=[self.hhmm], utc_offset_min=0).status_code, 200)
        self.tick(self.slot - 60)
        self.assertIsNone(self.hub.get("/api/v1/tanks/tank1/care").json()["active"])
        self.tick(self.slot + 5); self.tick(self.slot + 20)
        T.wait(lambda: self.count("fed") == 1, "one feeding")
        a = self.hub.get("/api/v1/tanks/tank1/care").json()["active"]
        self.assertEqual((a["kind"], a["relays"]), ("feed", ["pump"]))
        self.assertEqual(self.count("care_started"), 1)

    def test_a_time_long_past_is_skipped_not_fed_late(self):
        self.save(times=[self.hhmm], utc_offset_min=0)
        self.tick(self.slot + 3600)
        self.assertEqual(self.count("care_started"), 0)

    def test_no_feeding_during_maintenance_and_it_is_recorded(self):
        self.save(times=[self.hhmm], utc_offset_min=0)
        st = self.hub.app.state.hub.store
        st.set_care("tank1", {**st.care("tank1"), "active": {"kind": "maintenance", "until": self.slot + 600, "relays": ["pump"]}})
        self.tick(self.slot + 5)
        self.assertEqual((self.count("fed"), self.count("feed_missed")), (0, 1))

    def test_only_on_the_chosen_weekdays(self):
        today = datetime.fromtimestamp(self.slot, timezone.utc).weekday()
        self.assertEqual(self.save(times=[self.hhmm], utc_offset_min=0, days=127 ^ (1 << today)).status_code, 200)
        self.tick(self.slot + 5)
        self.assertEqual((self.count("care_started"), self.count("feed_missed")), (0, 0))
        self.save(times=[self.hhmm], utc_offset_min=0, days=1 << today); self.tick(self.slot + 5)
        T.wait(lambda: self.count("fed") == 1, "one feeding")

    def test_weekday_is_the_local_one(self):
        day = datetime.fromtimestamp(self.slot + 840 * 60, timezone.utc)                  # 14 h ahead: often already tomorrow there
        self.save(times=[day.strftime("%H:%M")], utc_offset_min=840, days=1 << day.weekday()); self.tick(self.slot + 5)
        T.wait(lambda: self.count("fed") == 1, "one feeding")

    def test_every_day_unless_said(self):
        self.save(times=[self.hhmm], utc_offset_min=0)
        self.assertEqual(self.hub.get("/api/v1/tanks/tank1/care").json()["feed"]["days"], 127)

    def test_bad_days_are_refused(self):
        for bad in (0, 128, "mon", True):
            self.assertEqual(self.save(times=[self.hhmm], utc_offset_min=0, days=bad).status_code, 422, bad)

    def test_bad_times_are_refused(self):
        for bad in (["25:00"], ["09:00"] * 7, "09:00"):
            self.assertEqual(self.save(times=bad, utc_offset_min=0).status_code, 422, bad)

if __name__ == "__main__": unittest.main()
