import pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.conn import stamp_override

class StampTest(unittest.TestCase):
    def test_remaining_time_becomes_a_deadline_that_stays_true_later(self):
        r = stamp_override({"override": {"state": "on", "ttl_s": 3600, "remaining_s": 3000}}, now=1000.0)
        self.assertEqual(r["override"]["until"], 4000.0)
    def test_no_override_is_left_alone(self):
        self.assertEqual(stamp_override({"override": None}, now=1.0), {"override": None})

if __name__ == "__main__": unittest.main()
