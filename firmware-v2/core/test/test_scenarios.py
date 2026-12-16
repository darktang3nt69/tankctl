"""A day at the tank, on the simulated device (real C++ core, virtual clock). Each test is one thing an owner does or suffers.
expectedFailure = a behaviour that surprises an owner and is not fixed; remove the marker when it is."""
import copy, pathlib, sys, unittest
from datetime import datetime
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import test_sim as S
from device_sim import tz_offset_s

H = 3600

def doc(rev=1, light=None, pump=None, windows="keep", tz=None):
    d = copy.deepcopy(S.BASE); d["rev"] = rev
    d["relays"][0].update(light or {}); d["relays"][1].update(pump or {})
    if windows != "keep": d["relays"][0]["schedule"] = None if windows is None else {"windows": [{"on": a, "off": b, "days": days} for a, b, days in windows]}
    if tz: d["device"]["tz"] = tz
    return d

class Day(unittest.TestCase):
    put, adv, state, relay = S.Sim.put, S.Sim.adv, S.Sim.state, S.Sim.relay
    def boot(self, at=(13, 59), d=None):
        S.Sim.setUp(self, S.utc_at(*at)); self.dev = self.c.app.state.device
        r = self.put(d or doc()); self.assertEqual(r.status_code, 200, r.text)
    def to(self, h, m, s=0, days=0):
        """Run the clock forward to a local time on 2026-12-16 (+days)."""
        n = S.utc_at(h, m, s) + days * 86400 - self.dev.utc; self.assertGreaterEqual(n, 0); self.adv(n)
    def on(self, name="light"): return self.relay(name)["on"]
    def switch(self, name, state, ttl, **kw):
        return self.c.post(f"/api/v1/relays/{name}/override", json={"state": state, "ttl_s": ttl, **kw}, headers=S.AUTH)
    def power_cut(self, seconds):
        self.dev.utc += seconds; self.dev.reboot()                    # the RTC keeps counting while the board is dark
    def types(self): return [e["type"] for e in self.c.get("/api/v1/events", headers=S.AUTH).json()["events"]]

    # -- timers ---------------------------------------------------------------------------------------------------
    def test_light_comes_on_and_goes_off_to_the_second(self):
        self.boot()
        self.to(13, 59, 59); self.assertFalse(self.on()); self.to(14, 0); self.assertTrue(self.on())
        self.to(19, 59, 59); self.assertTrue(self.on()); self.to(20, 0); self.assertFalse(self.on())
        self.assertTrue(self.on("pump"))

    def test_same_timer_next_day(self):
        self.boot(); self.to(14, 0, days=1); self.assertTrue(self.on()); self.to(20, 0, days=1); self.assertFalse(self.on())

    def test_split_day_morning_and_evening(self):
        self.boot((6, 0), doc(windows=[("07:00", "10:00", 127), ("17:00", "21:00", 127)]))
        for t, want in (((7, 0), True), ((10, 0), False), ((13, 0), False), ((17, 0), True), ((21, 0), False)):
            self.to(*t); self.assertEqual(self.on(), want, t)

    def test_overnight_window_crosses_midnight(self):
        self.boot((19, 0), doc(windows=[("20:00", "02:00", 127)]))
        self.to(20, 0); self.assertTrue(self.on()); self.to(0, 0, days=1); self.assertTrue(self.on()); self.to(2, 0, days=1); self.assertFalse(self.on())

    def test_weekday_choice_including_an_overnight_tail(self):
        wed = 1 << 2
        self.boot((19, 0), doc(windows=[("20:00", "02:00", wed)]))
        self.to(1, 0, days=1); self.assertTrue(self.on(), "Thursday 01:00 is still Wednesday's evening")
        self.to(20, 30, days=1); self.assertFalse(self.on(), "Thursday is not selected")

    def test_overlapping_windows_act_as_one(self):
        self.boot((8, 0), doc(windows=[("09:00", "12:00", 127), ("11:00", "13:00", 127)]))
        self.to(12, 30); self.assertTrue(self.on()); self.to(13, 0); self.assertFalse(self.on())

    def test_changing_the_timer_mid_window_applies_at_once(self):
        self.boot((15, 0)); self.assertTrue(self.on())
        self.put(doc(2, windows=[("18:00", "20:00", 127)])); self.assertFalse(self.on())
        self.put(doc(3, windows=[("14:00", "20:00", 127)])); self.assertTrue(self.on())

    # -- switching by hand ------------------------------------------------------------------------------------------
    def test_off_by_hand_during_the_window_returns_by_itself(self):
        self.boot((15, 0)); self.switch("light", "off", H); self.assertFalse(self.on())
        self.to(15, 59, 59); self.assertFalse(self.on()); self.to(16, 0, 1); self.assertTrue(self.on())

    def test_on_by_hand_late_at_night_goes_off_again(self):
        self.boot((23, 30)); self.switch("light", "on", H); self.assertTrue(self.on())
        self.to(0, 31, days=1); self.assertFalse(self.on())

    def test_hand_switch_that_outlasts_the_window_edge(self):
        self.boot((19, 30)); self.switch("light", "on", H)
        self.to(20, 10); self.assertTrue(self.on()); self.to(20, 31); self.assertFalse(self.on())

    def test_back_to_normal_undoes_the_hand_switch_at_once(self):
        self.boot((15, 0)); self.switch("light", "off", H)
        self.c.delete("/api/v1/relays/light/override", headers=S.AUTH); self.assertTrue(self.on())

    def test_double_tap_does_not_restart_the_timer(self):
        self.boot((15, 0)); self.switch("light", "off", 600, id="a"); self.adv(300); self.switch("light", "off", 600, id="a")
        self.adv(301); self.assertTrue(self.on())

    def test_saving_settings_keeps_a_running_hand_switch(self):
        self.boot((15, 0)); self.switch("pump", "off", 600); self.put(doc(2, windows=[("14:00", "21:00", 127)]))
        self.assertFalse(self.on("pump"))

    # -- power cuts and the clock -----------------------------------------------------------------------------------
    def test_power_cut_across_switch_on_time(self):
        self.boot((13, 0)); self.power_cut(2 * H); self.assertTrue(self.on(), "15:00 is inside the window")
        self.assertTrue(self.on("pump"))

    def test_power_cut_across_switch_off_time(self):
        self.boot((19, 0)); self.assertTrue(self.on()); self.power_cut(2 * H); self.assertFalse(self.on())

    def test_power_cut_ends_a_hand_switch_and_the_pump_runs_again(self):
        self.boot((15, 0)); self.switch("pump", "off", H); self.power_cut(60); self.assertTrue(self.on("pump"))

    def test_clock_lost_keeps_pump_running_and_light_safe(self):
        self.boot((15, 0)); self.dev.rtc_lost = True; self.power_cut(60); self.adv(120)
        self.assertFalse(self.state()["time"]["trusted"])
        self.assertEqual((self.on("light"), self.on("pump")), (False, True))

    def test_clock_set_again_resumes_the_timer(self):
        self.boot((15, 0)); self.dev.rtc_lost = True; self.power_cut(60)
        self.c.post("/api/v1/time", json={"utc": S.utc_at(15, 30)}, headers=S.AUTH); self.assertTrue(self.on())

    def test_indian_time_zone_as_the_web_app_writes_it(self):
        self.assertEqual(tz_offset_s("<+0530>-5:30"), 19800)          # the simulator must read it like the board does

    # -- the safety auto-off ----------------------------------------------------------------------------------------
    def test_runaway_light_is_cut_and_the_next_window_recovers_it(self):
        self.boot((13, 0), doc(light={"ceiling_s": H}))
        self.to(15, 0, 1); self.assertEqual((self.on(), self.relay("light")["latched"]), (False, True))
        self.to(14, 0, days=1); self.assertEqual((self.on(), self.relay("light")["latched"]), (True, False))

    def test_cut_relay_refuses_a_plain_tap_until_rearmed(self):
        self.boot((13, 59), doc(light={"ceiling_s": 60})); self.to(14, 2)
        self.assertEqual(self.switch("light", "on", 60).status_code, 409)
        self.assertEqual(self.c.post("/api/v1/relays/light/rearm", headers=S.AUTH).status_code, 200); self.assertTrue(self.on())

    def test_repeated_short_taps_do_not_dodge_the_auto_off(self):
        self.boot((10, 0), doc(light={"ceiling_s": 120}))
        for _ in range(4):
            self.switch("light", "on", 40); self.adv(40); self.switch("light", "off", 2); self.adv(2)
        self.assertTrue(self.relay("light")["latched"])

    def test_pump_is_never_cut(self):
        self.boot((0, 1)); self.to(0, 1, days=3); self.assertTrue(self.on("pump"))

    def test_a_light_set_to_always_on_stays_on(self):
        self.boot((9, 0), doc(windows=None, light={"default_state": "on", "ceiling_s": 16 * H}))   # the live tank's light: no timer, "Always on"
        self.adv(17 * H)                                                      # the light's hard limit is 16 h
        self.assertTrue(self.on())

    def test_an_always_on_light_still_honours_a_shorter_auto_off(self):
        self.boot((9, 0), doc(windows=None, light={"default_state": "on", "ceiling_s": H})); self.adv(H + 5)
        self.assertFalse(self.on())

    def test_an_always_on_heater_is_still_cut(self):
        d = doc(windows=None, light={"name": "heat", "kind": "heater", "default_state": "on", "ceiling_s": 21600})
        self.boot((9, 0), d); self.adv(6 * H + 5); self.assertFalse(self.on("heat"))

if __name__ == "__main__": unittest.main()
