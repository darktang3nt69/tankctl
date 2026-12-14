import asyncio, contextlib, time
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from .store import Store
from .conn import Conn
from .alerts.engine import Engine
from .alerts.rules import TYPES, DEFAULT_PARAMS
from .notify import Notifier
from .config import canonical_hash, schema_errors

def err(status, code, msg, **details): return JSONResponse({"error": {"code": code, "message": msg, "details": details}}, status_code=status)

def create_app(db_path="tankctl-hub.db", backoff=(1, 2, 4, 8, 15, 30), offline_after_s=30.0, dead_after_s=45.0, tick_s=15.0, notify_retry=(1, 2, 4)):
    """No human auth yet (06 §10 sessions/CSRF): put it behind the LAN/ingress until that lands."""
    hub = type("Hub", (), dict(store=Store(db_path), backoff=backoff, offline_after_s=offline_after_s, dead_after_s=dead_after_s, conns={}, tasks=set()))()
    hub.engine, hub.notifier = Engine(hub.store), Notifier(hub.store, retry=notify_retry)
    if not hub.store.rules():                                   # v1-parity defaults (06 §7.1)
        for name, type_, sev in (("Tank offline", "device_offline", "critical"), ("Connection fault", "connection_fault", "critical"),
                                 ("Water temperature", "temp_range", "warning"), ("Sensor invalid", "sensor_invalid", "warning"),
                                 ("Cutoff tripped", "cutoff_tripped", "critical"), ("Time untrusted", "time_untrusted", "warning"),
                                 ("Config invalid", "config_invalid", "warning")):
            hub.store.add_rule(name, type_, None, {}, sev)

    def evaluate(c):
        for n in hub.engine.evaluate(c.id, {"status": c.status, "state": c.state}, time.time()):
            t = asyncio.create_task(hub.notifier.dispatch(n)); hub.tasks.add(t); t.add_done_callback(hub.tasks.discard)
    hub.evaluate = evaluate

    async def tick():                                           # time-based transitions (for_s, offline), 06 §7.2
        while True:
            await asyncio.sleep(tick_s)
            for c in list(hub.conns.values()): evaluate(c)

    @contextlib.asynccontextmanager
    async def lifespan(app):
        for t in hub.store.tanks(): hub.conns[t["id"]] = c = Conn(hub, t); c.start()
        ticker = asyncio.create_task(tick())
        yield
        ticker.cancel()
        for c in hub.conns.values(): await c.stop()

    app = FastAPI(lifespan=lifespan); app.state.hub = hub
    B = "/api/v1"

    def conn_or_404(id):
        c = hub.conns.get(id)
        if not c: raise KeyError(id)
        return c
    @app.exception_handler(KeyError)
    async def _nf(_, e): return err(404, "unknown_tank", f"no tank {e.args[0]}")

    def view(c): return {"id": c.id, "name": c.tank["name"], "address": c.tank["address"], "status": c.status, "last_seen": c.last_seen, "drift": c.drift}

    @app.post(B + "/tanks", status_code=201)
    async def add_tank(request: Request):
        b = await request.json()
        if b["id"] in hub.conns: return err(409, "exists", "tank already registered")
        hub.store.add_tank(b["id"], b.get("name", b["id"]), b["address"], b["token"])
        hub.conns[b["id"]] = c = Conn(hub, hub.store.tank(b["id"])); c.start(); return view(c)
    @app.get(B + "/tanks")
    def tanks(): return {"tanks": [view(c) for c in hub.conns.values()]}
    @app.get(B + "/tanks/{id}")
    def tank(id: str): return view(conn_or_404(id))
    @app.delete(B + "/tanks/{id}")
    async def del_tank(id: str, purge: bool = False):
        c = conn_or_404(id); await c.stop(); del hub.conns[id]; hub.store.del_tank(id, purge); return {"deleted": id}
    @app.get(B + "/tanks/{id}/state")
    def state(id: str): c = conn_or_404(id); return {**view(c), "state": c.state}

    # -- config -------------------------------------------------------------------------------------------------
    @app.get(B + "/tanks/{id}/config")
    def get_config(id: str):
        c = conn_or_404(id); i = hub.store.intent(id)
        return {"intent": {k: i[k] for k in ("rev", "hash", "doc", "state")} if i else None, "device_rev": c.dev_rev, "drift": c.drift}
    @app.get(B + "/tanks/{id}/config/revs")
    def revs(id: str): conn_or_404(id); return {"revs": hub.store.revs(id)}

    @app.put(B + "/tanks/{id}/config")
    async def put_config(id: str, request: Request):
        c = conn_or_404(id); body = await request.json(); doc = {k: v for k, v in body["doc"].items() if k != "rev"}
        errs = schema_errors(doc)
        if errs: return err(422, "validation_failed", "config rejected", errors=errs)
        if doc["device"]["id"] != id: return err(422, "validation_failed", "device.id must equal the tank id", errors=[{"pointer": "/device/id", "code": "id_mismatch"}])
        async with c.lock:
            if c.streaming and not c.fault:
                rev, state = await c.push_new(doc, "user", body.get("note", ""))
            else:                                           # queued: reconcile pushes it on (re)connect
                rev = max(hub.store.max_rev(id), c.dev_rev) + 1; state = "pending"
                hub.store.add_rev(id, rev, doc, canonical_hash(doc), "user", body.get("note", "")); hub.store.set_intent(id, rev)
        errors = (hub.store.rev(id, rev) or {}).get("errors")
        return JSONResponse({"rev": rev, "state": state, **({"errors": errors} if errors else {})}, status_code={"applied": 200, "pending": 202, "rejected": 422}[state])

    @app.post(B + "/tanks/{id}/config/adopt")
    async def adopt(id: str):
        c = conn_or_404(id); rev = hub.store.latest_rev_in_state(id, "candidate")
        if rev is None: return err(409, "no_candidate", "no device-ahead config to adopt")
        hub.store.set_rev_state(id, rev, "applied"); hub.store.set_intent(id, rev); c.drift = None; return {"rev": rev, "state": "applied"}
    @app.post(B + "/tanks/{id}/config/overwrite")
    async def overwrite(id: str):
        c = conn_or_404(id); i = hub.store.intent(id)
        if not i: return err(409, "no_intent", "no intended config")
        async with c.lock: rev, state = await c.push_new(i["doc"], "user", "overwrite device")
        return JSONResponse({"rev": rev, "state": state}, status_code=200 if state == "applied" else 202)

    # -- device commands (proxied through the tank's lock) ----------------------------------------------------------
    async def proxy(c, method, path, **kw):
        async with c.lock:
            try: r = await c.call(method, path, **kw)
            except Exception: return err(503, "device_unreachable", f"{c.id} is {c.status}")
        return JSONResponse(r.json(), status_code=r.status_code)
    @app.post(B + "/tanks/{id}/relays/{name}/override")
    async def override(id: str, name: str, request: Request): return await proxy(conn_or_404(id), "POST", f"/relays/{name}/override", json=await request.json())
    @app.delete(B + "/tanks/{id}/relays/{name}/override")
    async def cancel(id: str, name: str): return await proxy(conn_or_404(id), "DELETE", f"/relays/{name}/override")
    @app.post(B + "/tanks/{id}/relays/{name}/rearm")
    async def rearm(id: str, name: str): return await proxy(conn_or_404(id), "POST", f"/relays/{name}/rearm")
    @app.post(B + "/tanks/{id}/reboot")
    async def reboot(id: str): return await proxy(conn_or_404(id), "POST", "/reboot")

    # -- history / events ---------------------------------------------------------------------------------------------
    @app.get(B + "/tanks/{id}/history")
    def history(id: str, frm: float = 0, to: float = 2**62, limit: int = 2000):
        conn_or_404(id); return {"samples": hub.store.samples(id, frm, to, limit)}
    @app.get(B + "/tanks/{id}/events")
    def events(id: str, limit: int = 100, type: str | None = None):
        conn_or_404(id); return {"events": hub.store.events(id, limit, type)}

    # -- alerts / notify ------------------------------------------------------------------------------------------------
    def rule_body(b, patch=False):
        if not patch or "type" in b:
            if b.get("type") not in TYPES: return None, err(422, "validation_failed", f"type must be one of {list(TYPES)}")
        if "severity" in b and b["severity"] not in ("info", "warning", "critical"): return None, err(422, "validation_failed", "bad severity")
        if "params" in b and not isinstance(b["params"], dict): return None, err(422, "validation_failed", "params must be an object")
        return b, None
    @app.get(B + "/alerts/rules")
    def rules(): return {"rules": hub.store.rules()}
    @app.post(B + "/alerts/rules", status_code=201)
    async def add_rule(request: Request):
        b, e = rule_body(await request.json())
        if e: return e
        return {"id": hub.store.add_rule(b.get("name", b["type"]), b["type"], b.get("tank_id"), b.get("params", {}), b.get("severity", "warning"), b.get("cooldown_s", 600), b.get("notify_targets"))}
    @app.patch(B + "/alerts/rules/{rid}")
    async def patch_rule(rid: int, request: Request):
        old = hub.store.rule_by_id(rid)
        if not old: return err(404, "unknown_rule", f"no rule {rid}")
        b, e = rule_body(await request.json(), patch=True)
        if e: return e
        if "params" in b: b["params"] = {**old["params"], **b["params"]}
        hub.store.update_rule(rid, **{k: v for k, v in b.items() if k in ("name", "tank_id", "params", "severity", "cooldown_s", "enabled", "notify_targets")})
        return hub.store.rule_by_id(rid)
    @app.delete(B + "/alerts/rules/{rid}")
    def del_rule(rid: int): hub.store.del_rule(rid); return {"deleted": rid}
    @app.get(B + "/alerts/active")
    def active_alerts(): return {"active": hub.store.active_alerts()}
    @app.post(B + "/alerts/{rid}/{tank}/ack")
    def ack(rid: int, tank: str, subject: str = ""):
        return {"acked": True} if hub.engine.ack(rid, tank, subject) else err(409, "not_firing", "no firing alert to ack")
    @app.get(B + "/notify/targets")
    def targets(): return {"targets": hub.store.targets()}
    @app.post(B + "/notify/targets", status_code=201)
    async def add_target(request: Request):
        b = await request.json()
        if b.get("kind") not in ("ntfy", "webhook"): return err(422, "validation_failed", "kind must be ntfy or webhook")
        return {"id": hub.store.add_target(b.get("name", b["kind"]), b["kind"], b["config"])}
    @app.delete(B + "/notify/targets/{tid}")
    def del_target(tid: int): hub.store.del_target(tid); return {"deleted": tid}
    @app.post(B + "/notify/targets/{tid}/test")
    async def test_target(tid: int):
        t = hub.store.target(tid)
        if not t: return err(404, "unknown_target", f"no target {tid}")
        n = {"kind": "firing", "tank_id": "-", "tank_name": "TankCtl", "subject": "", "message": "test notification", "ts": int(time.time()),
             "rule": {"id": 0, "name": "test", "type": "test", "severity": "info", "notify_targets": None}}
        return {"delivered": await hub.notifier.send(t, n)}

    @app.get("/healthz")
    def healthz(): return {"ok": True, "tanks": len(hub.conns)}
    return app
