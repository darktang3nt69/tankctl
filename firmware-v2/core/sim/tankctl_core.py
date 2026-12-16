"""ctypes wrapper over libtankctl_core (c_api.cpp): the REAL C++ core, driven from Python (simulator, hub tests).
Build the library first: pwsh firmware-v2/core/run_tests.ps1"""
import ctypes as C, pathlib, sys

_ext = {"win32": "dll", "darwin": "dylib"}.get(sys.platform, "so")
_lib = C.CDLL(str(pathlib.Path(__file__).resolve().parent.parent / "build" / f"tankctl_core.{_ext}"))

KINDS = ("light", "pump", "co2", "heater", "generic")
REASONS = ("cutoff_latched", "config_invalid", "override", "manual_hold", "fail_safe", "schedule", "default")
EVENTS = ("relay_changed", "override_started", "override_ended", "cutoff_tripped", "cutoff_rearmed",
          "time_trusted", "time_untrusted", "time_corrected", "rtc_drift_large", "config_applied")
OV_RESULTS = ("started", "replaced", "same", "bad_ttl", "latched", "no_relay")
ERRORS = ("dup_relay_name", "dup_gpio", "window_equal", "ceiling_required", "ceiling_exceeds_hard", "dup_sensor_id", "temp_from_missing")
BUILD_UTC = 1767225600   # 2026-01-01; RTC readings before this are untrusted

class _Window(C.Structure): _fields_ = [("on_min", C.c_uint16), ("off_min", C.c_uint16), ("days", C.c_uint8)]
class _Relay(C.Structure):
    _fields_ = [("name", C.c_char * 17), ("kind", C.c_uint8), ("gpio", C.c_uint8), ("ceiling_s", C.c_uint32),
                ("n_windows", C.c_uint8), ("has_schedule", C.c_uint8), ("w", _Window * 4),
                ("default_on", C.c_uint8), ("fail_safe_on", C.c_uint8), ("manual", C.c_uint8), ("manual_on", C.c_uint8)]
class _Sensor(C.Structure): _fields_ = [("id", C.c_char * 17), ("kind", C.c_uint8), ("gpio", C.c_uint8), ("temp_from", C.c_char * 17)]
class _Config(C.Structure):
    _fields_ = [("n_relays", C.c_uint8), ("n_sensors", C.c_uint8), ("relays", _Relay * 8), ("sensors", _Sensor * 4),
                ("ack_generic_unbounded", C.c_uint8)]
class _State(C.Structure): _fields_ = [("on", C.c_uint8), ("reason", C.c_uint8), ("latched", C.c_uint8), ("override_active", C.c_uint8)]
class _Event(C.Structure): _fields_ = [("type", C.c_uint8), ("relay", C.c_int8), ("on", C.c_uint8), ("reason", C.c_uint8)]
class _Err(C.Structure): _fields_ = [("code", C.c_uint8), ("relay", C.c_int8), ("sensor", C.c_int8), ("window", C.c_int8)]

_lib.tc_new.restype = C.c_void_p
_lib.tc_free.argtypes = [C.c_void_p]
_lib.tc_apply_config.argtypes = [C.c_void_p, C.POINTER(_Config)]
_lib.tc_validate.argtypes = [C.POINTER(_Config), C.POINTER(_Err), C.c_int]
_lib.tc_tick.argtypes = [C.c_void_p, C.c_uint64, C.c_uint8, C.c_uint8, C.c_uint8, C.c_int64, C.c_int64, C.c_int32, C.c_uint8]
_lib.tc_relay_state.argtypes = [C.c_void_p, C.c_int, C.POINTER(_State)]
_lib.tc_drain.argtypes = [C.c_void_p, C.POINTER(_Event), C.c_int]
_lib.tc_set_override.argtypes = [C.c_void_p, C.c_int, C.c_uint8, C.c_uint32, C.c_uint32, C.c_uint8, C.c_uint64]
_lib.tc_cancel_override.argtypes = [C.c_void_p, C.c_int]
_lib.tc_rearm.argtypes = [C.c_void_p, C.c_int]
_lib.tc_time_sntp.argtypes = [C.c_void_p, C.c_int64, C.c_int64]
_lib.tc_time_manual.argtypes = [C.c_void_p]
_lib.tc_time_trusted.argtypes = [C.c_void_p]
_lib.tc_n_relays.argtypes = [C.c_void_p]

def make_config(relays, sensors=(), ack_generic_unbounded=False):
    """relays: dicts {name, kind, gpio, ceiling_s=0, windows=[(on_min, off_min, days)]|None, default_on, fail_safe_on, manual, manual_on}
       sensors: dicts {id, kind: 0=ds18b20|1=tds_adc, gpio, temp_from=''}"""
    c = _Config(); c.n_relays = len(relays); c.n_sensors = len(sensors); c.ack_generic_unbounded = ack_generic_unbounded
    for i, r in enumerate(relays):
        x = c.relays[i]; x.name = r["name"].encode(); x.kind = KINDS.index(r["kind"]); x.gpio = r["gpio"]
        x.ceiling_s = r.get("ceiling_s", 0)
        wins = r.get("windows"); x.has_schedule = wins is not None; x.n_windows = len(wins or ())
        for j, (on, off, days) in enumerate(wins or ()): x.w[j].on_min, x.w[j].off_min, x.w[j].days = on, off, days
        x.default_on, x.fail_safe_on = r.get("default_on", False), r.get("fail_safe_on", False)
        x.manual, x.manual_on = r.get("manual", False), r.get("manual_on", False)
    for i, s in enumerate(sensors):
        x = c.sensors[i]; x.id = s["id"].encode(); x.kind = s["kind"]; x.gpio = s["gpio"]; x.temp_from = s.get("temp_from", "").encode()
    return c

def validate(cfg):
    errs = (_Err * 16)(); n = _lib.tc_validate(C.byref(cfg), errs, 16)
    return [(ERRORS[e.code], e.relay, e.sensor, e.window) for e in errs[:n]]

class Core:
    def __init__(self): self._h = _lib.tc_new()
    def __del__(self):
        if getattr(self, "_h", None): _lib.tc_free(self._h)
    def apply_config(self, cfg): return bool(_lib.tc_apply_config(self._h, C.byref(cfg)))
    def tick(self, mono_ms, local_sod_s, local_dow, utc_s, rtc_ok=True, lost_power=False, osf=False, build_utc_s=BUILD_UTC):
        _lib.tc_tick(self._h, mono_ms, rtc_ok, lost_power, osf, utc_s, build_utc_s, local_sod_s, local_dow)
    def relay(self, i):
        s = _State(); _lib.tc_relay_state(self._h, i, C.byref(s))
        return {"on": bool(s.on), "reason": REASONS[s.reason], "latched": bool(s.latched), "override_active": bool(s.override_active)}
    def drain(self, max=32):
        ev = (_Event * max)(); n = _lib.tc_drain(self._h, ev, max)
        return [{"type": EVENTS[e.type], "relay": e.relay, "on": bool(e.on), "reason": e.reason} for e in ev[:n]]
    def set_override(self, relay, on, ttl_s, id=0, rearm=False, mono_ms=0):
        return OV_RESULTS[_lib.tc_set_override(self._h, relay, on, ttl_s, id, rearm, mono_ms)]
    def cancel_override(self, relay): return bool(_lib.tc_cancel_override(self._h, relay))
    def rearm(self, relay): return bool(_lib.tc_rearm(self._h, relay))
    def time_sntp(self, sntp_utc_s, rtc_utc_s): _lib.tc_time_sntp(self._h, sntp_utc_s, rtc_utc_s)
    def time_manual(self): _lib.tc_time_manual(self._h)
    @property
    def time_trusted(self): return bool(_lib.tc_time_trusted(self._h))
    @property
    def n_relays(self): return _lib.tc_n_relays(self._h)
