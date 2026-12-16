"""Pure alert conditions (06 §7.1). active(type, params, snap) -> [(subject, message)] currently true, or None = unknown (keep state)."""
LIVE = ("online", "degraded")

DEFAULT_PARAMS = {
    "device_offline": {"for_s": 60, "resolve_s": 0, "notify_on_resolve": True},   # "back online" is certain: clear at once
    "connection_fault": {"for_s": 0},
    "temp_range": {"min_c": 20, "max_c": 30, "for_s": 30, "notify_on_resolve": True},
    "tds_range": {"min": None, "max": None, "for_s": 60},
    "sensor_invalid": {"for_s": 120},
    "cutoff_tripped": {"for_s": 0},                 # state-based (relay latched) rather than event-based, so it also resolves on re-arm
    "time_untrusted": {"for_s": 300},
    "config_invalid": {"for_s": 0},
    "wifi_weak": {"rssi": -80, "for_s": 300},
}
TYPES = tuple(DEFAULT_PARAMS)

def _range(name, lo, hi, unit, s):
    v = s.get("sensors", {}).get(name, {})
    if not v.get("valid") or v.get("value") is None: return []          # invalid readings are sensor_invalid's job
    x = v["value"]
    label = {"water_temp": "Water temperature"}.get(name, name.upper())
    if lo is not None and x < lo: return [("", f"{label} is {x:.1f}{unit}, below the {lo}{unit} limit")]
    if hi is not None and x > hi: return [("", f"{label} is {x:.1f}{unit}, above the {hi}{unit} limit")]
    return []

def active(rtype, p, snap):
    st, s = snap["status"], snap["state"] or {}
    if rtype == "device_offline": return [("", "tank is offline")] if st == "offline" else []
    if rtype == "connection_fault": return [(st, f"tank connection fault: {st}")] if st in ("identity_mismatch", "auth_failed") else []
    if st not in LIVE: return None
    if rtype == "temp_range": return _range("water_temp", p.get("min_c"), p.get("max_c"), " °C", s)
    if rtype == "tds_range": return _range("tds", p.get("min"), p.get("max"), " ppm", s)
    if rtype == "sensor_invalid": return [(k, f"sensor {k} invalid") for k, v in s.get("sensors", {}).items() if not v.get("valid", True)]
    if rtype == "cutoff_tripped": return [(k, f"relay {k} cutoff tripped") for k, v in s.get("relays", {}).items() if v.get("latched")]
    if rtype == "time_untrusted": return [("", "device time is untrusted")] if not s.get("time", {}).get("trusted", True) else []
    if rtype == "config_invalid":
        c = s.get("config", {}); return [("", "device config invalid")] if c.get("rev", 0) > 0 and not c.get("valid", True) else []
    if rtype == "wifi_weak":
        r = s.get("net", {}).get("rssi"); return [("", f"weak wifi {r} dBm")] if r is not None and r < p.get("rssi", -80) else []
    return []
