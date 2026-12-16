"""Feed button and maintenance window: switch chosen relays off for a while, and remind when maintenance is due.

The "off" is an ordinary device override with a time limit, so the device switches back by itself even if the hub dies."""
import asyncio, re, time, uuid
from datetime import datetime, timezone
from fastapi import Request
from fastapi.responses import JSONResponse

LIMITS = {"feed": 60, "maintenance": 240}                      # longest window, minutes
DEFAULTS = {"feed": {"relays": ["pump"], "minutes": 10}, "maintenance": {"relays": ["pump"], "minutes": 60, "schedule": None}}
LATE_S = 6 * 3600

def due(s, now, reminded):
    """The local date (YYYY-MM-DD) to remind for, or None. Weeks are counted from the week the schedule was saved.
    ponytail: a fixed UTC offset taken from the browser that saved it; store an IANA zone if daylight saving ever matters."""
    off = s["utc_offset_min"] * 60
    local = datetime.fromtimestamp(now + off, timezone.utc)
    h, m = map(int, s["time"].split(":"))
    late = (local.hour * 3600 + local.minute * 60) - (h * 3600 + m * 60)
    week = lambda t: (datetime.fromtimestamp(t + off, timezone.utc).toordinal() - 1) // 7
    day = local.strftime("%Y-%m-%d")
    if not (s["days"] >> local.weekday() & 1) or not 0 <= late < LATE_S or day == reminded: return None
    return day if (week(now) - week(s["since"])) % s["every_weeks"] == 0 else None

def check(kind, c):
    """Cleaned settings for one window, or a sentence saying what is wrong."""
    if not isinstance(c, dict): return f"{kind} settings are missing"
    relays, minutes = c.get("relays"), c.get("minutes")
    if not (isinstance(relays, list) and relays and all(isinstance(r, str) and re.fullmatch(r"\w{1,32}", r) for r in relays)): return f"{kind}: choose at least one relay"
    if type(minutes) is not int or not 1 <= minutes <= LIMITS[kind]: return f"{kind}: minutes must be 1 to {LIMITS[kind]}"
    out = {"relays": list(dict.fromkeys(relays)), "minutes": minutes}
    if kind == "maintenance":
        s = c.get("schedule")
        if s is not None:
            if not (isinstance(s, dict) and type(s.get("days")) is int and 1 <= s["days"] <= 127): return "choose at least one day"
            if not (isinstance(s.get("time"), str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", s["time"])): return "time must be HH:MM"
            if type(s.get("every_weeks")) is not int or not 1 <= s["every_weeks"] <= 12: return "weeks must be 1 to 12"
            if type(s.get("utc_offset_min")) is not int or not -840 <= s["utc_offset_min"] <= 840: return "bad time zone offset"
            s = {k: s[k] for k in ("days", "time", "every_weeks", "utc_offset_min")}
        out["schedule"] = s
    return out

def register(app, hub, B, conn_or_404, err):
    st = hub.store
    def load(id):
        d = st.care(id)
        return {**DEFAULTS, "active": None, "reminded": None, **d}
    def view(id):
        d = load(id); a = d["active"]
        return {"feed": d["feed"], "maintenance": d["maintenance"], "active": a if a and a["until"] > time.time() else None}

    def finish(id, d, kind):
        d["active"] = None; st.set_care(id, d); hub.engine.maint.discard(id)
        if kind == "maintenance": st.add_event(id, 0, None, now_iso(), "note", {"kind": "maintenance", "text": ""}, "user")
        hub.bus.publish(id, "care", {"active": None})

    async def cancel(c, relays):
        """Returns the relays that could not be switched back (the device's own timer still will)."""
        failed = []
        for r in relays:
            try:
                if (await c.call("DELETE", f"/relays/{r}/override")).status_code >= 400: failed.append(r)
            except Exception: failed.append(r)
        return failed

    def paused(id):
        """True while maintenance runs: nothing may feed the tank then."""
        a = load(id)["active"]
        return bool(a and a["kind"] == "maintenance" and a["until"] > time.time())
    hub.feeding_paused = paused

    @app.get(B + "/tanks/{id}/care")
    def get_care(id: str): conn_or_404(id); return view(id)

    @app.put(B + "/tanks/{id}/care")
    async def put_care(id: str, request: Request):
        b = await request.json(); conn_or_404(id)
        clean = {k: check(k, b.get(k)) for k in LIMITS}
        for v in clean.values():
            if isinstance(v, str): return err(422, "validation_failed", v)
        d = load(id)
        if s := clean["maintenance"]["schedule"]:
            old = d["maintenance"].get("schedule")
            s["since"] = old["since"] if old and old["every_weeks"] == s["every_weeks"] else time.time()      # editing the time keeps which week is "on"
        st.set_care(id, {**d, **clean}); return view(id)

    @app.post(B + "/tanks/{id}/care/start")
    async def start(id: str, request: Request):
        kind = (await request.json()).get("kind"); c = conn_or_404(id)
        if kind not in LIMITS: return err(422, "validation_failed", "kind must be feed or maintenance")
        async with c.lock:
            d = load(id); a = d["active"]
            if a and a["until"] > time.time() and a["kind"] != kind: return err(409, "busy", f"{a['kind']} is still running; finish it first")
            cfg, run = d[kind], uuid.uuid4().hex[:8]
            done = []
            for r in cfg["relays"]:
                try: res = await c.call("POST", f"/relays/{r}/override", json={"state": "off", "ttl_s": cfg["minutes"] * 60, "id": f"{kind}-{run}-{r}"})
                except Exception: await cancel(c, done); return err(503, "device_unreachable", f"{id} is {c.status}")
                if res.status_code >= 400:
                    await cancel(c, done); return JSONResponse(res.json(), status_code=res.status_code)
                done.append(r)
            fed = None                                                             # None: no feeder on this tank
            if kind == "feed" and not (a and a["until"] > time.time()):             # once per feeding, not on a repeated tap
                try:
                    code = (await c.call("POST", "/feeder")).status_code
                    if code != 404: fed = code < 300
                except Exception: fed = False
            d["active"] = {"kind": kind, "until": int(time.time()) + cfg["minutes"] * 60, "relays": done, "fed": fed}; st.set_care(id, d)
            if kind == "maintenance": hub.engine.maint.add(id)                    # water changes upset the readings; do not page anyone for that
            st.add_event(id, 0, None, now_iso(), "care_started", {"kind": kind, "relays": done, "minutes": cfg["minutes"]}, "user")
        hub.bus.publish(id, "care", {"active": d["active"]})
        return view(id)

    @app.post(B + "/tanks/{id}/care/stop")
    async def stop(id: str):
        c = conn_or_404(id)
        async with c.lock:
            d = load(id); a = d["active"]
            if not a: return view(id)
            if await cancel(c, a["relays"]): return err(503, "device_unreachable", "could not reach the tank; it switches back by itself when the time runs out")
            finish(id, d, a["kind"])
        return view(id)

    def tick(now=None):
        """Called from the hub's loop: close windows that ran out, hold alerts during maintenance, send due reminders."""
        now = time.time() if now is None else now
        for t in st.tanks():
            d = load(t["id"]); a = d["active"]
            if a and a["until"] <= now: finish(t["id"], d, a["kind"]); a = None
            if a and a["kind"] == "maintenance": hub.engine.maint.add(t["id"])
            s = d["maintenance"].get("schedule")
            if s and (day := due(s, now, d["reminded"])):
                d["reminded"] = day; st.set_care(t["id"], d)
                st.add_event(t["id"], 0, None, now_iso(), "maintenance_due", {}, "hub")
                n = {"kind": "firing", "tank_id": t["id"], "tank_name": t["name"] or t["id"], "message": "Maintenance is due today.", "ts": int(now),
                     "rule": {"id": 0, "name": "Maintenance due", "type": "maintenance", "severity": "info", "notify_targets": None}}
                task = asyncio.create_task(hub.notifier.dispatch(n)); hub.tasks.add(task); task.add_done_callback(hub.tasks.discard)
    hub.care_tick = tick

def now_iso(): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
