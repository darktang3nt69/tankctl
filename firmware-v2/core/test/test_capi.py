"""The Python wrapper drives the real core through the C ABI. Run via run_tests.ps1 (builds the library first)."""
import pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "sim"))
import tankctl_core as tc

UTC0, HMS = 1797000000, lambda h, m, s=0: h * 3600 + m * 60 + s
LIGHT = dict(name="light", kind="light", gpio=26, ceiling_s=23400, windows=[(14 * 60, 20 * 60, 127)])
PUMP = dict(name="pump", kind="pump", gpio=27, default_on=True, fail_safe_on=True)

def run(core, t0_sod, seconds, start=0, dow=2):
    """1 s ticks from local time-of-day t0_sod; returns all drained events."""
    ev = []
    for t in range(start, start + seconds):
        core.tick(t * 1000, (t0_sod + t) % 86400, dow, UTC0 + t); ev += core.drain()
    return ev

class CApi(unittest.TestCase):
    def test_normal_day_edge(self):
        c = tc.Core(); self.assertTrue(c.apply_config(tc.make_config([LIGHT, PUMP])))
        ev = run(c, HMS(13, 59), 60)                              # 13:59:00 .. 13:59:59
        self.assertEqual(c.relay(0), {"on": False, "reason": "schedule", "latched": False, "override_active": False})
        self.assertEqual(c.relay(1)["reason"], "default"); self.assertTrue(c.relay(1)["on"])
        ev += run(c, HMS(13, 59), 1, start=60)                    # 14:00:00
        self.assertTrue(c.relay(0)["on"])
        changes = [e for e in ev if e["type"] == "relay_changed" and e["relay"] == 0]
        self.assertEqual([e["on"] for e in changes], [False, True])
        self.assertEqual([e["type"] for e in ev].count("config_applied"), 1)               # queued by apply_config, drained by first run()
        self.assertTrue(c.time_trusted and c.n_relays == 2)

    def test_validate_reports_indices(self):
        bad = tc.make_config([LIGHT, dict(PUMP, gpio=26)])
        self.assertEqual(tc.validate(bad), [("dup_gpio", 1, -1, -1)])
        c = tc.Core(); self.assertFalse(c.apply_config(bad)); self.assertEqual(c.n_relays, 0)
        self.assertEqual(tc.validate(tc.make_config([dict(LIGHT, ceiling_s=0)])), [("ceiling_required", 0, -1, -1)])

    def test_ceiling_latch_and_rearm(self):
        c = tc.Core(); c.apply_config(tc.make_config([dict(LIGHT, ceiling_s=60, windows=[(0, 1439, 127)])]))
        ev = run(c, HMS(12, 0), 61)
        self.assertEqual([e["type"] for e in ev].count("cutoff_tripped"), 1)
        self.assertEqual(c.relay(0), {"on": False, "reason": "cutoff_latched", "latched": True, "override_active": False})
        self.assertEqual(c.set_override(0, True, 30, 1, False, 61000), "latched")
        self.assertEqual(c.set_override(0, True, 30, 1, True, 61000), "started")
        run(c, HMS(12, 0), 1, start=61)
        self.assertEqual((c.relay(0)["on"], c.relay(0)["reason"], c.relay(0)["latched"]), (True, "override", False))
        self.assertEqual(c.set_override(9, True, 30, 2, False, 0), "no_relay")
        self.assertFalse(c.rearm(0))

    def test_time_untrusted_and_sntp(self):
        c = tc.Core(); c.apply_config(tc.make_config([LIGHT]))
        run(c, HMS(16, 0), 2)
        self.assertEqual(c.relay(0)["reason"], "schedule")
        c.tick(2000, HMS(16, 0, 2), 2, UTC0 + 2, lost_power=True)
        self.assertFalse(c.time_trusted); self.assertEqual(c.relay(0)["reason"], "fail_safe")
        c.time_sntp(UTC0 + 3, 946684800); c.tick(3000, HMS(16, 0, 3), 2, UTC0 + 3)
        self.assertTrue(c.time_trusted); self.assertEqual(c.relay(0)["reason"], "schedule")

if __name__ == "__main__":
    unittest.main()
