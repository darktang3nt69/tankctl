"""ok -> pending -> firing -> ok state machine per (rule, tank, subject), time injected (06 §7.2). Returns notices; I/O lives elsewhere."""
import time
from .rules import active, DEFAULT_PARAMS
from ..settings import in_quiet

def iso(t): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))

class Engine:
    def __init__(self, store): self.st, self.ui, self.maint, self.quiet, self.remind, self.snoozed = store, [], set(), False, 0, False          # ui: firing/resolved notices for the browser, regardless of notify flags

    def evaluate(self, tank, snap, now):
        s = self.st.settings_for(tank); self.quiet, self.remind, self.snoozed = in_quiet(s["quiet"], now), s["remind_after_min"], s["snooze_until"] > now
        mine = [r for r in self.st.rules() if r["tank_id"] in (None, tank)]
        own = {r["type"] for r in mine if r["tank_id"] == tank}                 # a tank's own rule wins over the global one, switched on or off
        rules = [r for r in mine if r["enabled"]]
        out = []
        live = {r["id"] for r in rules if not (r["tank_id"] is None and r["type"] in own)}
        for a in self.st.active_alerts():                                     # a rule that was disabled, re-scoped, deleted or overridden can no longer clear its own alert
            if a["tank_id"] == tank and a["rule_id"] not in live: self.st.del_alert(a["rule_id"], tank, a["subject"])
        for r in rules:
            if r["tank_id"] is None and r["type"] in own: continue            # per-tank rule overrides the global one of the same type
            p = {"resolve_s": 30, **DEFAULT_PARAMS[r["type"]], **r["params"]}
            res = active(r["type"], p, snap)
            if res is None:                                                  # unknown: firing stays, but a wait starts again
                for x in self.st.alert_rows(r["id"], tank):
                    if x["state"] == "pending": self.st.del_alert(r["id"], tank, x["subject"])
                continue
            cur = dict(res); rows = {x["subject"]: x for x in self.st.alert_rows(r["id"], tank)}
            for sub, msg in cur.items(): self._true(r, p, tank, sub, msg, rows.get(sub), now, out)
            for sub, row in rows.items():
                if sub not in cur: self._false(r, p, tank, sub, row, now, out)
        return out

    def _held(self, r, tank): return self.snoozed or ((self.quiet or tank in self.maint) and r["severity"] != "critical")      # a snooze is the user's own call: it holds critical ones too

    def _notice(self, kind, r, tank, sub, msg, now, since=None):
        t = self.st.tank(tank) or {}
        return {"kind": kind, "since": since, "tank_id": tank, "tank_name": t.get("name") or tank, "subject": sub, "message": msg, "ts": int(now),
                "rule": {k: r[k] for k in ("id", "name", "type", "severity", "notify_targets")}}

    def _true(self, r, p, tank, sub, msg, row, now, out):
        base = {"rule_id": r["id"], "tank_id": tank, "subject": sub, "detail": msg, "false_since": None}
        if row is None or row["state"] == "pending":
            since = row["since"] if row else now
            if now - since >= p.get("for_s", 0):
                held = self._held(r, tank)                                          # quiet hours: warnings wait (last_notified stays empty so one goes out when the window ends)
                self.st.set_alert({**base, "state": "firing", "since": now, "last_notified": None if held else now, "acked": 0}); n = self._notice("firing", r, tank, sub, msg, now); self.ui.append(n)
                if not held: out.append(n)
                self.st.add_event(tank, 0, None, iso(now), "alert_fired", {"rule": r["name"], "subject": sub, "message": msg}, "hub")
            elif row is None: self.st.set_alert({**base, "state": "pending", "since": now, "last_notified": None, "acked": 0})
            return
        keep = {**row, "false_since": None, "detail": msg}                   # firing; a flap inside resolve_s cancels the pending resolve
        due = row["last_notified"] is None or (self.remind > 0 and now - row["last_notified"] >= self.remind * 60)
        if not row["acked"] and not self._held(r, tank) and due:
            keep["last_notified"] = now; out.append(self._notice("renotify", r, tank, sub, msg, now))
        self.st.set_alert(keep)

    def _false(self, r, p, tank, sub, row, now, out):
        if row["state"] == "pending": self.st.del_alert(r["id"], tank, sub); return
        fs = row["false_since"] if row["false_since"] is not None else now
        if now - fs < p.get("resolve_s", 30): self.st.set_alert({**row, "false_since": fs}); return
        self.st.del_alert(r["id"], tank, sub)
        n = self._notice("resolved", r, tank, sub, f"Back to normal. This has cleared: {row['detail']}", now, row["since"]); self.ui.append(n)
        if p.get("notify_on_resolve") and row["last_notified"] is not None and not self.snoozed: out.append(n)       # good news is not held, but only if the problem was ever announced
        self.st.add_event(tank, 0, None, iso(now), "alert_resolved", {"rule": r["name"], "subject": sub}, "hub")

    def ack(self, rule_id, tank, subject=""): return self.st.ack_alert(rule_id, tank, subject)
