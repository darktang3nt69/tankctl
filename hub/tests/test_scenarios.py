"""A day of feeding, water changes and reminders: real hub, simulated tank.
expectedFailure = a behaviour that surprises an owner and is not fixed; remove the marker when it is."""
import pathlib, sys, time, unittest
from datetime import datetime, timezone
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent)]
import test_hub as T
import test_feed_times as F
from app.care import due

class Day(unittest.TestCase):
    simpost, simget, add, status, online, put = T.Hub.simpost, T.Hub.simget, T.Hub.add, T.Hub.status, T.Hub.online, T.Hub.put
    setUp, save, tick, count = F.FeedTimes.setUp, F.FeedTimes.save, F.FeedTimes.tick, F.FeedTimes.count

    def hm(self, t): return datetime.fromtimestamp(t, timezone.utc).strftime("%H:%M")
    def times(self, *slots): self.assertEqual(self.save(times=[self.hm(s) for s in slots], utc_offset_min=0).status_code, 200)
    def care(self, path, **body): return self.hub.post(f"/api/v1/tanks/tank1/care/{path}", json=body)
    def pump(self): return self.simget("/api/v1/state")["relays"]["pump"]
    def fed(self, n): T.wait(lambda: self.count("fed") == n, f"{n} feedings")
    def unplug(self):
        self.sim.stop(); T.wait(lambda: self.status() == "offline", "offline", 15)

    def test_morning_and_evening_feedings_both_happen(self):
        self.times(self.slot, self.slot + 1800)
        self.tick(self.slot + 5); self.fed(1)
        self.sim.app.state.device.core.cancel_override(1); time.sleep(10.5)     # the board refuses a second feed within 10 s
        self.tick(self.slot + 1805); self.fed(2)

    def test_tank_back_within_ten_minutes_is_still_fed_once(self):
        self.times(self.slot); self.unplug(); self.tick(self.slot + 120)
        self.assertEqual((self.count("fed"), self.count("feed_missed")), (0, 0))
        self.sim.start(); T.wait(lambda: self.status() == "online", "back", 15)
        self.tick(self.slot + 300); self.tick(self.slot + 320); self.fed(1)

    def test_tank_away_too_long_is_reported_not_fed_late(self):
        self.times(self.slot); self.unplug(); self.tick(self.slot + 700); self.tick(self.slot + 720)
        self.assertEqual((self.count("fed"), self.count("feed_missed")), (0, 1))

    def test_tapping_feed_twice_feeds_once(self):
        self.assertEqual(self.care("start", kind="feed").status_code, 200); self.care("start", kind="feed")
        time.sleep(0.5); self.assertEqual(self.count("fed"), 1)
        self.assertFalse(self.pump()["on"])

    def test_ending_a_feeding_early_brings_the_pump_back(self):
        self.care("start", kind="feed"); self.care("stop"); self.assertTrue(self.pump()["on"])

    def test_no_feeding_in_the_middle_of_a_water_change(self):
        self.assertEqual(self.care("start", kind="maintenance").status_code, 200)
        self.assertEqual(self.care("start", kind="feed").status_code, 409)
        self.care("stop"); self.assertTrue(self.pump()["on"])

    def test_feeding_does_not_shorten_a_pump_off_i_set_by_hand(self):
        self.hub.post("/api/v1/tanks/tank1/relays/pump/override", json={"state": "off", "ttl_s": 3600})
        self.assertFalse(self.pump()["on"])
        self.care("start", kind="feed")
        self.assertGreater(self.pump()["override"]["remaining_s"], 3000, "the hour off became the 10 minute feeding pause")
        self.care("stop"); self.assertFalse(self.pump()["on"], "ending the feeding must not undo my own off")

    def test_a_second_time_inside_the_pump_pause_is_not_silently_lost(self):
        self.times(self.slot, self.slot + 300)
        self.tick(self.slot + 5); self.fed(1)
        a = self.hub.app.state.hub.store.care("tank1")["active"]
        self.tick(min(self.slot + 305, a["until"] - 1))
        self.assertEqual(self.count("fed") + self.count("feed_missed"), 2)

    def test_a_tap_on_feed_just_before_a_set_time_counts_as_that_feeding(self):
        self.times(self.slot); self.care("start", kind="feed")
        until = self.hub.app.state.hub.store.care("tank1")["active"]["until"]
        self.tick(min(self.slot + 5, until - 1))
        self.assertEqual((self.count("fed"), self.count("feed_missed")), (1, 0))

    def test_a_feeding_missed_while_the_hub_was_down_all_night_is_recorded(self):
        self.times(self.slot); self.tick(self.slot + 7 * 3600)
        self.assertEqual(self.count("feed_missed"), 1)

class WaterChangeReminder(unittest.TestCase):
    """Sunday 10:00 India time, every second week."""
    at = staticmethod(lambda d, h, m=0: datetime(2026, 12, d, h, m, tzinfo=T.IST).timestamp())
    s = {"days": 1 << 6, "time": "10:00", "every_weeks": 2, "utc_offset_min": 330, "since": datetime(2026, 12, 14, tzinfo=T.IST).timestamp()}

    def test_due_on_the_day_once(self):
        self.assertIsNone(due(self.s, self.at(20, 9, 59), None))
        self.assertEqual(due(self.s, self.at(20, 10), None), "2026-12-20")
        self.assertIsNone(due(self.s, self.at(20, 11), "2026-12-20"))

    def test_skips_the_off_week(self):
        self.assertIsNone(due(self.s, self.at(27, 10), "2026-12-20"))

if __name__ == "__main__": unittest.main()
