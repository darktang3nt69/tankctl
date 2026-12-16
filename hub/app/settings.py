"""Settings the user can change from the web page; stored as JSON per key (store.get_settings / set_settings)."""
import re, time

DEFAULTS = {"quiet": {"enabled": False, "start": "22:00", "end": "07:00"}, "remind_after_min": 10, "retention_days": 0}
RETENTION = (0, 30, 90, 180, 365)                                  # 0 = keep everything
HHMM = re.compile(r"([01]\d|2[0-3]):[0-5]\d")

def problems(b):
    """Names of the fields that are not acceptable; [] when fine."""
    bad = [k for k in b if k not in DEFAULTS]
    q = b.get("quiet")
    if q is not None:
        if not isinstance(q, dict) or not isinstance(q.get("enabled"), bool): bad.append("quiet")
        else:
            bad += [f"quiet.{k}" for k in ("start", "end") if not HHMM.fullmatch(str(q.get(k, "")))]
            if not bad and q["enabled"] and q["start"] == q["end"]: bad.append("quiet.end")          # would mean "always quiet"
    r = b.get("remind_after_min")
    if "remind_after_min" in b and not (isinstance(r, int) and not isinstance(r, bool) and 0 <= r <= 1440): bad.append("remind_after_min")
    if "retention_days" in b and b["retention_days"] not in RETENTION: bad.append("retention_days")
    return bad

def in_quiet(q, now):
    """True when `now` (epoch, hub's local time zone) is inside the quiet window; the window may wrap midnight."""
    if not q.get("enabled"): return False
    t = time.localtime(now); cur = f"{t.tm_hour:02d}:{t.tm_min:02d}"
    s, e = q["start"], q["end"]
    return s <= cur < e if s < e else (cur >= s or cur < e)
