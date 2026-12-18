"""Settings the user can change from the web page; stored as JSON per key (store.get_settings / set_settings)."""
import re, time

DEFAULTS = {"quiet": {"enabled": False, "start": "22:00", "end": "07:00"}, "remind_after_min": 10, "retention_days": 0}
RETENTION = (0, 30, 90, 180, 365)                                  # 0 = keep everything
HHMM = re.compile(r"([01]\d|2[0-3]):[0-5]\d")

def problems(b, tank=False):
    """Names of the fields that are not acceptable; [] when fine. A tank may also set notify_targets and snooze_hours, and null puts a field back to the global value."""
    bad = [k for k in b if k not in DEFAULTS and not (tank and k in ("notify_targets", "snooze_hours"))]
    for k in b:
        if k in bad or (tank and b[k] is None): continue
        v = b[k]
        if k == "quiet":
            if not isinstance(v, dict) or not isinstance(v.get("enabled"), bool): bad.append("quiet")
            else:
                bad += [f"quiet.{x}" for x in ("start", "end") if not HHMM.fullmatch(str(v.get(x, "")))]
                if not bad and v["enabled"] and v["start"] == v["end"]: bad.append("quiet.end")          # would mean "always quiet"
        elif k == "remind_after_min":
            if not (isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 1440): bad.append(k)
        elif k == "retention_days":
            if v not in RETENTION or isinstance(v, bool): bad.append(k)
        elif k == "notify_targets":
            if not (isinstance(v, list) and all(isinstance(i, int) and not isinstance(i, bool) for i in v)): bad.append(k)
        elif k == "snooze_hours":
            if not (isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 168): bad.append(k)
    return bad

def in_quiet(q, now):
    """True when `now` (epoch, hub's local time zone) is inside the quiet window; the window may wrap midnight."""
    if not q.get("enabled"): return False
    t = time.localtime(now); cur = f"{t.tm_hour:02d}:{t.tm_min:02d}"
    s, e = q["start"], q["end"]
    return s <= cur < e if s < e else (cur >= s or cur < e)
