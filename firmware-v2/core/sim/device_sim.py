"""Simulated TankCtl device: the REAL C++ core behind the doc-04 HTTP/WS API, on a virtual clock.
  create_app(token, device_id, start_utc, autorun=False, speed=1.0) -> Starlette/FastAPI app
  Sim-only control: POST /sim/advance {seconds}, /sim/rtc {lost_power}, /sim/sensor {water_temp, tds, valid}
Simplifications (ponytail): TZ parsed as fixed offset (no DST rules); no ceiling_remaining_s / next_edge; no rate limits; no ping frames."""
import asyncio, hashlib, hmac, json, pathlib, queue, re, threading, time, zlib
from datetime import datetime, timedelta, timezone
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from jsonschema import Draft202012Validator
from starlette.websockets import WebSocket, WebSocketDisconnect
import tankctl_core as tc

SCHEMA = Draft202012Validator(json.loads((pathlib.Path(__file__).resolve().parents[3] / "contract" / "config.schema.json").read_text()))
SEM_POINTER = {"dup_relay_name": "/relays/{r}/name", "dup_gpio": None, "window_equal": "/relays/{r}/schedule/windows/{w}",
               "ceiling_required": "/relays/{r}/ceiling_s", "ceiling_exceeds_hard": "/relays/{r}/ceiling_s",
               "dup_sensor_id": "/sensors/{s}/id", "temp_from_missing": "/sensors/{s}/temp_from"}

def canonical_hash(doc):
    d = {k: v for k, v in doc.items() if k != "rev"}                       # hash identifies content, not revision (05 §8)
    return hashlib.sha256(json.dumps(d, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]

def tz_offset_s(tz):                                                       # "IST-5:30" -> +19800 (POSIX sign is inverted); DST ignored
    m = re.match(r"^(?:[A-Za-z]+|<[^>]*>)([+-]?)(\d{1,2})(?::(\d{2}))?", tz)
    if not m: return 0
    secs = int(m.group(2)) * 3600 + int(m.group(3) or 0) * 60
    return secs if m.group(1) == "-" else -secs

def _min(s): h, m = s.split(":"); return int(h) * 60 + int(m)

def to_tc(doc):
    relays = [dict(name=r["name"], kind=r["kind"], gpio=r["gpio"], ceiling_s=r["ceiling_s"] or 0,
                   windows=None if r["schedule"] is None else [(_min(w["on"]), _min(w["off"]), w["days"]) for w in r["schedule"]["windows"]],
                   default_on=r["default_state"] == "on", fail_safe_on=r["fail_safe"] == "on",
                   manual=r["mode"] == "manual", manual_on=r.get("manual_state") == "on") for r in doc["relays"]]
    sensors = [dict(id=s["id"], kind=0 if s["kind"] == "ds18b20" else 1, gpio=s["gpio"], temp_from=s.get("temp_from", "")) for s in doc["sensors"]]
    return tc.make_config(relays, sensors, doc.get("ack", {}).get("generic_unbounded", False))

def iso(utc): return datetime.fromtimestamp(utc, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

class ApiError(Exception):
    def __init__(self, status, code, message, details=None): self.status, self.body = status, {"error": {"code": code, "message": message, "details": details or {}}}

class SimDevice:
    def __init__(self, device_id, start_utc):
        self.id, self.lock = device_id, threading.RLock()
        self.utc, self.boot_count, self.rtc_lost = start_utc, 0, False
        self.nvs = None                                                    # persisted {"doc","rev","hash"}; survives reboot
        self.sensor = {"water_temp": 25.0, "tds": 182.0, "valid": True}
        self.subs = []
        self.reboot()

    def reboot(self):
        with self.lock:
            self.boot_count += 1; self.boot_id = 2917000 + self.boot_count
            self.core, self.mono_ms, self.uptime_s = tc.Core(), 0, 0
            self.ov, self.events, self.seq, self.history = {}, [], 0, []
            self.emit("boot", {"boot_count": self.boot_count, "fw": "3.0.0-sim"})
            if self.nvs: self.core.apply_config(to_tc(self.nvs["doc"]))
            self.reeval()                                                  # device ticks right at boot, not 1 s later

    # -- helpers ------------------------------------------------------------------------------------------------
    def tz(self): return self.nvs["doc"]["device"]["tz"] if self.nvs else "UTC0"
    def local(self):
        t = self.utc + tz_offset_s(self.tz()); return t % 86400, (t // 86400 + 3) % 7          # 1970-01-01 was a Thursday
    def idx(self, name):
        for i, r in enumerate(self.nvs["doc"]["relays"] if self.nvs else []):
            if r["name"] == name: return i
        raise ApiError(404, "unknown_relay", f"no relay '{name}'")
    def broadcast(self, msg):
        msg = {"v": 1, "ts": iso(self.utc), "boot_id": self.boot_id, **msg}
        for q in self.subs: q.put(msg)
    def emit(self, type_, data):
        self.seq += 1; e = {"seq": self.seq, "t": iso(self.utc), "type": type_, "data": data}
        self.events = (self.events + [e])[-64:]; self.broadcast({"type": "event", "data": e})

    def relay_view(self, i):
        name = self.nvs["doc"]["relays"][i]["name"]; r = self.core.relay(i); spec = self.nvs["doc"]["relays"][i]
        ov = self.ov.get(name) if r["override_active"] else None
        if ov: ov = {**ov, "remaining_s": max(0, round((ov["until_ms"] - self.mono_ms) / 1000))} ; ov.pop("until_ms")
        return {"on": r["on"], "reason": r["reason"], "mode": spec["mode"], "latched": r["latched"], "ceiling_s": spec["ceiling_s"], "override": ov}

    def collect(self):                                                     # core events -> event ring + WS stream
        for e in self.core.drain():
            t, i = e["type"], e["relay"]
            name = self.nvs["doc"]["relays"][i]["name"] if i >= 0 and self.nvs else None
            if t == "relay_changed": data = {"relay": name, "on": e["on"], "reason": tc.REASONS[e["reason"]]}
            elif t == "override_started": data = {"relay": name, "state": "on" if e["on"] else "off"}
            elif t == "override_ended": data = {"relay": name, "reason": "cancelled" if e["reason"] else "expired"}
            elif t in ("cutoff_tripped", "cutoff_rearmed"): data = {"relay": name}
            elif t == "config_applied" and self.nvs: data = {"rev": self.nvs["rev"], "hash": self.nvs["hash"]}
            else: data = {}
            self.emit(t, data)
            if t == "relay_changed": self.broadcast({"type": "relay", "data": {"name": name, **self.relay_view(i)}})

    # -- virtual time -----------------------------------------------------------------------------------------------
    def reeval(self):                                                      # device re-runs the core right after API mutations, not only on the 1 s tick
        sod, dow = self.local()
        self.core.tick(self.mono_ms, sod, dow, self.utc, lost_power=self.rtc_lost)
        for name in [n for n, o in self.ov.items() if o["until_ms"] <= self.mono_ms]: del self.ov[name]
        self.collect()

    def tick_once(self):
        with self.lock:
            self.utc += 1; self.mono_ms += 1000; self.uptime_s += 1
            self.reeval()
            if self.uptime_s % 60 == 0:
                self.history = (self.history + [{"t": iso(self.utc), "water_temp": self.sensor["water_temp"] if self.sensor["valid"] else None,
                                                 "tds": self.sensor["tds"] if self.sensor["valid"] else None, "flags": 0 if self.sensor["valid"] else 3}])[-1440:]
            if self.uptime_s % 10 == 0:
                self.broadcast({"type": "sample", "data": {**{k: {"v": self.sensor[k], "valid": self.sensor["valid"]} for k in self.fitted()}, "rssi": -58}})

    def fitted(self):
        """Only sensors in the config are reported; before there is a config, both (the simulator has both)."""
        if not self.nvs: return ["water_temp", "tds"]
        kinds = {s["kind"] for s in self.nvs["doc"]["sensors"]}
        return [k for k, kind in (("water_temp", "ds18b20"), ("tds", "tds_adc")) if kind in kinds]

    def feed(self):
        f = (self.nvs or {}).get("doc", {}).get("feeder")
        if not f: raise ApiError(404, "no_feeder", "this tank has no feeder configured")
        self.emit("fed", {"angle": f["angle"], "portions": f["portions"]})
        return {"fed": True}

    def pintest(self, body):
        kind, gpio = body.get("type"), body.get("gpio")
        if kind not in ("relay", "feeder") or gpio not in (2, 4, 5, 12, 13, 14, 16, 17, 18, 19, 25, 26, 27, 32, 33):
            raise ApiError(422, "validation_failed", "type must be relay or feeder, on an output pin")
        doc = (self.nvs or {}).get("doc", {})
        used = [x["gpio"] for x in doc.get("relays", []) + doc.get("sensors", [])]
        if kind == "relay" and doc.get("feeder"): used.append(doc["feeder"]["gpio"])
        if gpio in used: raise ApiError(409, "pin_in_use", f"GPIO {gpio} is already in use; use that item's own test")
        return {"testing": True}

    # -- API operations -----------------------------------------------------------------------------------------------
    def info(self):
        return {"id": self.id, "mac": "24:6F:28:00:00:01", "fw": "3.0.0-sim", "schema": 1, "api": 1, "capabilities": ["relays", "ds18b20", "tds", "history", "ws"],
                "enrolled": True, "boot_id": self.boot_id, "provisioning": False}

    def state(self):
        c = self.nvs
        local = datetime.fromtimestamp(self.utc + tz_offset_s(self.tz()), timezone.utc)
        off = tz_offset_s(self.tz()); sign = "+" if off >= 0 else "-"
        return {"schema": 1, "boot_id": self.boot_id, "uptime_s": self.uptime_s, "fw": "3.0.0-sim",
                "time": {"trusted": self.core.time_trusted, "source": "rtc", "utc": iso(self.utc), "tz": self.tz(),
                         "local": local.strftime("%Y-%m-%dT%H:%M:%S") + f"{sign}{abs(off) // 3600:02d}:{abs(off) % 3600 // 60:02d}"},
                "config": {"rev": c["rev"] if c else 0, "hash": c["hash"] if c else None, "valid": c is not None},
                "relays": {r["name"]: self.relay_view(i) for i, r in enumerate(c["doc"]["relays"])} if c else {},
                "sensors": {k: {"value": self.sensor[k], "valid": self.sensor["valid"], "unit": "C" if k == "water_temp" else "ppm"} for k in self.fitted()},
                "net": {"rssi": -58, "ws_clients": len(self.subs)}, "health": {"free_heap": 142000, "min_free_heap": 118000, "boot_count": self.boot_count}}

    def put_config(self, doc):
        errs = [{"pointer": "/" + "/".join(map(str, e.absolute_path)), "code": e.validator, "message": e.message[:120]} for e in SCHEMA.iter_errors(doc)]
        if errs: raise ApiError(422, "validation_failed", "config rejected", {"errors": errs})
        sem = tc.validate(to_tc(doc))
        if sem:
            out = []
            for code, r, s, w in sem:
                ptr = SEM_POINTER[code] or ("/relays/%d/gpio" % r if r >= 0 else "/sensors/%d/gpio" % s)
                out.append({"pointer": ptr.format(r=r, s=s, w=w), "code": code})
            raise ApiError(422, "validation_failed", "config rejected", {"errors": out})
        if doc["device"]["id"] != self.id: raise ApiError(409, "id_mismatch", "device.id does not match this device")
        h, cur = canonical_hash(doc), self.nvs
        if cur and doc["rev"] == cur["rev"] and h == cur["hash"]: return {"rev": cur["rev"], "hash": h, "warnings": []}
        if cur and doc["rev"] <= cur["rev"]: raise ApiError(409, "stale_rev", f"config rev {doc['rev']} is not newer than {cur['rev']}", {"current_rev": cur["rev"], "current_hash": cur["hash"]})
        if not self.core.apply_config(to_tc(doc)): raise ApiError(422, "validation_failed", "core rejected config")
        self.nvs = {"doc": doc, "rev": doc["rev"], "hash": h}
        self.reeval(); self.broadcast({"type": "config", "data": {"rev": doc["rev"], "hash": h}})
        return {"rev": doc["rev"], "hash": h, "warnings": []}

    def set_override(self, name, body):
        i = self.idx(name); on = body.get("state") == "on"; ttl = body.get("ttl_s", 0); oid = str(body.get("id") or "")
        res = self.core.set_override(i, on, ttl, zlib.crc32(oid.encode()) if oid else 0, bool(body.get("rearm")), self.mono_ms)
        if res == "latched": raise ApiError(409, "relay_latched", f"{name} is latched; re-arm first")
        if res == "bad_ttl": raise ApiError(422, "validation_failed", "ttl_s must be 1..86400", {"errors": [{"pointer": "/ttl_s", "code": "range"}]})
        if res in ("started", "replaced"):
            self.ov[name] = {"state": body["state"], "ttl_s": ttl, "id": oid or None, "source": body.get("source", "api"), "until_ms": self.mono_ms + ttl * 1000}
        self.tick_nothing()
        return {"override": self.relay_view(i)["override"], "relay": self.relay_view(i)}

    def tick_nothing(self): self.reeval()

def create_app(token="tok", device_id="tank1", start_utc=None, autorun=False, speed=1.0):
    dev = SimDevice(device_id, int(start_utc if start_utc is not None else time.time()))
    app = FastAPI()
    app.state.device = dev

    async def runner():
        while True:
            dev.tick_once(); await asyncio.sleep(1 / speed)

    @app.on_event("startup")
    async def _start():
        if autorun: app.state.task = asyncio.create_task(runner())

    @app.exception_handler(ApiError)
    async def _api_err(_, e): return JSONResponse(e.body, status_code=e.status)

    @app.middleware("http")
    async def auth(request: Request, call_next):
        p = request.url.path
        if p != "/api/v1/info" and p != "/ws" and request.headers.get("authorization") != f"Bearer {token}":
            return JSONResponse({"error": {"code": "unauthorized", "message": "bad or missing token", "details": {}}}, status_code=401)
        return await call_next(request)

    B = "/api/v1"
    @app.get(f"{B}/info")
    def info(nonce: str = ""):
        i = dev.info()
        if 16 <= len(nonce) <= 64: i["proof"] = hmac.new(token.encode(), f"tankctl-proof:{nonce}".encode(), hashlib.sha256).hexdigest()
        return i
    @app.get(f"{B}/state")
    def state():
        with dev.lock: return dev.state()
    @app.get(f"{B}/config")
    def get_config():
        if not dev.nvs: raise ApiError(404, "not_found", "no config")
        return {"config": dev.nvs["doc"], "rev": dev.nvs["rev"], "hash": dev.nvs["hash"]}
    @app.put(f"{B}/config")
    async def put_config(request: Request):
        try: doc = await request.json()
        except ValueError: raise ApiError(400, "bad_json", "body is not JSON")
        with dev.lock: return dev.put_config(doc)
    @app.post(f"{B}/test")
    async def pintest(request: Request):
        body = await request.json()
        with dev.lock: return dev.pintest(body)
    @app.post(f"{B}/feeder")
    def feeder():
        with dev.lock: return dev.feed()
    @app.post(B + "/relays/{name}/override")
    async def override(name: str, request: Request):
        with dev.lock: return dev.set_override(name, await request.json())
    @app.delete(B + "/relays/{name}/override")
    def cancel(name: str):
        with dev.lock:
            ok = dev.core.cancel_override(dev.idx(name)); dev.ov.pop(name, None); dev.reeval(); return {"cancelled": ok}
    @app.post(B + "/relays/{name}/rearm")
    def rearm(name: str):
        with dev.lock:
            if not dev.core.rearm(dev.idx(name)): raise ApiError(409, "not_latched", f"{name} is not latched")
            dev.reeval(); return {"rearmed": True}
    @app.get(f"{B}/events")
    def events(boot_id: int = 0, since_seq: int = 0, max: int = 100):
        with dev.lock:
            out = {"boot_id": dev.boot_id, "next_seq": dev.seq + 1}
            if boot_id != dev.boot_id: out["reset"] = True; since_seq = 0
            out["events"] = [e for e in dev.events if e["seq"] > since_seq][:max]; return out
    @app.get(f"{B}/history")
    def history(since: int = 0, until: int = 2**32, max: int = 500):
        with dev.lock: rows = [s for s in dev.history if since <= datetime.fromisoformat(s["t"].replace("Z", "+00:00")).timestamp() <= until]
        return {"boot_id": dev.boot_id, "period_s": 60, "samples": rows[:min(max, 500)]}
    @app.post(f"{B}/time")
    async def set_time(request: Request):
        body = await request.json()
        with dev.lock: dev.utc, dev.rtc_lost = int(body["utc"]), False; dev.core.time_manual(); dev.reeval(); return {"ok": True}
    @app.post(f"{B}/reboot")
    def reboot():
        dev.reboot(); return {"rebooting": True}

    @app.post("/sim/advance")
    async def sim_advance(request: Request):
        n = int((await request.json())["seconds"])
        with dev.lock:
            for _ in range(n): dev.tick_once()
        return {"utc": iso(dev.utc)}
    @app.post("/sim/rtc")
    async def sim_rtc(request: Request):
        dev.rtc_lost = bool((await request.json()).get("lost_power")); return {"ok": True}
    @app.post("/sim/sensor")
    async def sim_sensor(request: Request):
        dev.sensor.update(await request.json()); return {"ok": True}

    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        await sock.accept()
        try:
            first = await asyncio.wait_for(sock.receive_json(), 3)
            if first.get("op") != "auth" or first.get("token") != token: await sock.close(4401); return
        except (asyncio.TimeoutError, WebSocketDisconnect, ValueError): await sock.close(4401); return
        q = queue.Queue()
        with dev.lock: dev.subs.append(q); hello = {"v": 1, "type": "hello", "ts": iso(dev.utc), "boot_id": dev.boot_id, "data": {"info": dev.info(), "state": dev.state()}}
        try:
            await sock.send_json(hello)
            while True:
                while True:
                    try: await sock.send_json(q.get_nowait())
                    except queue.Empty: break
                try: await asyncio.wait_for(sock.receive_json(), 0.05)
                except asyncio.TimeoutError: pass
        except WebSocketDisconnect: pass
        finally: dev.subs.remove(q)
    return app
