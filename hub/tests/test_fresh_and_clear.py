"""What the screen shows must be what the tank is doing, a refused save must not be forgotten, and messages must explain themselves."""
import copy, pathlib, sys, time, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent)]
import httpx
import test_hub as T
from app.text import compose, title

class Fresh(unittest.TestCase):
    simpost, simget, add, status, online, put = T.Hub.simpost, T.Hub.simget, T.Hub.add, T.Hub.status, T.Hub.online, T.Hub.put
    def setUp(self):
        T.Hub.setUp(self); self.online()
        self.assertEqual(self.put(T.doc()).status_code, 200)
        T.wait(lambda: self.light().get("ceiling_s") == 23400, "first settings")
    def light(self): return ((self.hub.get("/api/v1/tanks/tank1/state").json()["state"] or {}).get("relays", {})).get("light", {})

    def test_a_changed_auto_off_is_shown_at_once(self):
        self.put(T.doc(ceiling_s=7200))
        T.wait(lambda: self.light().get("ceiling_s") == 7200, "the new auto-off")

    def test_a_longer_manual_switch_updates_the_countdown(self):
        for ttl in (60, 3600):
            self.hub.post("/api/v1/tanks/tank1/relays/light/override", json={"state": "off", "ttl_s": ttl, "id": f"t{ttl}"})
            T.wait(lambda: (self.light().get("override") or {}).get("ttl_s") == ttl, f"countdown of {ttl} s")

    def test_open_pages_are_told_when_the_settings_stop_matching(self):
        hub = self.hub.app.state.hub; seen = []; real = hub.bus.publish
        hub.bus.publish = lambda id, type, data: (seen.append((type, data)), real(id, type, data))
        hub.conns["tank1"].drift = "device_ahead"; self.hub.portal.call(hub.evaluate, hub.conns["tank1"])
        self.assertIn(("drift", {"drift": "device_ahead"}), seen)

    def test_a_save_the_tank_refuses_for_now_says_why_and_is_sent_later(self):
        c = self.hub.app.state.hub.conns["tank1"]; real = c.call
        async def busy(method, path, **kw):
            if method == "PUT" and path == "/config": return httpx.Response(429, json={"error": {"code": "config_rate_limited", "message": "more than 12 config writes in an hour"}})
            return await real(method, path, **kw)
        c.call = busy
        r = self.put(T.doc(ceiling_s=7200))
        self.assertEqual((r.status_code, r.json()["state"]), (202, "pending"))
        self.assertIn("12 times an hour", r.json()["reason"])
        c.call = real
        self.hub.portal.call(self.hub.app.state.hub.retry_saves)
        T.wait(lambda: self.simget("/api/v1/config")["config"]["relays"][0]["ceiling_s"] == 7200, "the queued save")

def notice(type, name, message="m", kind="firing", **extra):
    return {"kind": kind, "tank_name": "Pond", "message": message, "ts": 1000, "rule": {"name": name, "type": type, "severity": "critical"}, **extra}

class Messages(unittest.TestCase):
    def test_every_alert_says_what_it_means_and_what_to_do(self):
        for type_ in ("device_offline", "connection_fault", "temp_range", "tds_range", "sensor_invalid", "cutoff_tripped",
                      "time_untrusted", "config_invalid", "wifi_weak", "feed_missed", "maintenance_due"):
            text = compose(notice(type_, "x", "Something happened."))
            for part in ("What happened", "Something happened.", "What it means", "What to do", "• "):
                self.assertIn(part, text, type_)

    def test_good_news_says_how_long_it_lasted(self):
        text = compose(notice("device_offline", "Tank offline", "Back to normal: The tank is not answering.", "resolved", since=1000 - 12 * 60))
        self.assertIn("Lasted 12 min", text); self.assertNotIn("What to do", text)

    def test_default_rule_names_read_as_plain_words(self):
        self.assertEqual(title(notice("cutoff_tripped", "Cutoff tripped")), "Pond: Switched off for safety")
        self.assertEqual(title(notice("cutoff_tripped", "My own name")), "Pond: My own name")

    def test_an_unknown_kind_is_sent_as_it_is(self):
        self.assertEqual(compose(notice("test", "test", "This is a test.")), "This is a test.")

if __name__ == "__main__": unittest.main()
