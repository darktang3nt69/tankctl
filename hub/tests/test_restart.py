"""What a hub restart must not lose: updates in flight, a feeding in flight, messages in flight, and what happened meanwhile."""
import asyncio, pathlib, sys, time, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent)]
import test_ota
from app.conn import Conn
from app.notify import Notifier
from app.store import Store

NOW = lambda: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

class Updates(unittest.TestCase):
    setUp, upload, push, status, running = (test_ota.Ota.setUp, test_ota.Ota.upload, test_ota.Ota.push, test_ota.Ota.status, test_ota.Ota.running)
    def age(self):
        st = self.hub.app.state.hub.store; d = st.ota_status("t1"); st.set_ota_status("t1", {**d, "sent": d["sent"] - 901})
    def test_an_update_is_not_called_failed_before_the_tank_is_heard_from_again(self):
        self.upload(); self.running("3.0.0"); self.push(); self.age()
        self.hub.app.state.hub.conns["t1"].state = None               # just restarted
        self.assertEqual(self.status()["state"], "acknowledged")
        self.running("3.0.1"); self.assertEqual(self.status()["state"], "installed")
    def test_an_update_cut_off_while_sending_is_not_left_sending(self):
        self.upload(); st = self.hub.app.state.hub.store
        st.set_ota_status("t1", {"version": "3.0.1", "state": "sending", "detail": "", "sent": time.time(), "done": None, "after": 0})
        self.hub.app.state.hub.ota_boot()
        self.assertEqual(self.status()["state"], "no_answer")
        self.running("3.0.1"); self.assertEqual(self.status()["state"], "installed")

class Feeding(unittest.TestCase):
    setUp = test_ota.Ota.setUp
    def test_a_feeding_cut_off_by_a_restart_is_reported_once(self):
        hub = self.hub.app.state.hub
        hub.store.set_care("t1", {"feeding": "08:00"})
        self.hub.portal.call(self.boot); self.hub.portal.call(self.boot)
        missed = hub.store.events("t1", type="feed_missed")
        self.assertEqual(len(missed), 1); self.assertNotIn("feeding", hub.store.care("t1"))
    async def boot(self): self.hub.app.state.hub.care_boot()

class Messages(unittest.TestCase):
    def setUp(self):
        self.st = Store(":memory:"); self.st.add_target("d", "webhook", {"url": "http://x"}); self.posted = []
    def notifier(self, send):
        n = Notifier(self.st); n.send = send; return n
    def notice(self, ts): return {"kind": "firing", "tank_id": "t1", "message": "hi", "ts": ts, "rule": {"notify_targets": None}}
    def test_a_message_cut_off_by_a_restart_is_sent_after_it_unless_stale(self):
        async def stuck(t, n, now=None): await asyncio.sleep(60)
        async def ok(t, n, now=None): self.posted.append(n["ts"]); return True
        async def go():
            self.st.settings_for = lambda tank: {"notify_targets": None}
            for ts in (int(time.time()), 1000):
                task = asyncio.create_task(self.notifier(stuck).dispatch(self.notice(ts))); await asyncio.sleep(0.01); task.cancel()
            await self.notifier(ok).resend(); await self.notifier(ok).resend()
        asyncio.run(go())
        self.assertEqual(len(self.posted), 1); self.assertGreater(self.posted[0], 1000)

class Away(unittest.TestCase):
    setUp = test_ota.Ota.setUp
    def test_what_happened_while_the_hub_was_away_is_told_in_one_message(self):
        hub = self.hub.app.state.hub; told = []
        async def dispatch(n): told.append(n["message"])
        hub.notifier.dispatch = dispatch
        events = [{"seq": 2, "t": NOW(), "type": "relay_changed", "data": {"relay": "light", "on": True}},
                  {"seq": 3, "t": NOW(), "type": "fed", "data": {"portions": 1}},
                  {"seq": 4, "t": "2020-01-01T00:00:00Z", "type": "fed", "data": {}}]
        async def go():
            c = hub.conns["t1"]; c.catch_up = True
            c.away(events); c.away(events); await asyncio.sleep(0.01)
        self.hub.portal.call(go)
        self.assertEqual(told, ["While the hub was away: the light switched once, the feeder fed once."])

if __name__ == "__main__": unittest.main()
