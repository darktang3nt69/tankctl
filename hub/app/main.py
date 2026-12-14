import contextlib
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from .store import Store
from .conn import Conn
from .config import canonical_hash, schema_errors

def err(status, code, msg, **details): return JSONResponse({"error": {"code": code, "message": msg, "details": details}}, status_code=status)

def create_app(db_path="tankctl-hub.db", backoff=(1, 2, 4, 8, 15, 30), offline_after_s=30.0, dead_after_s=45.0):
    """No human auth yet (06 §10 sessions/CSRF): put it behind the LAN/ingress until that lands."""
    hub = type("Hub", (), dict(store=Store(db_path), backoff=backoff, offline_after_s=offline_after_s, dead_after_s=dead_after_s, conns={}))()

    @contextlib.asynccontextmanager
    async def lifespan(app):
        for t in hub.store.tanks(): hub.conns[t["id"]] = c = Conn(hub, t); c.start()
        yield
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

    @app.get("/healthz")
    def healthz(): return {"ok": True, "tanks": len(hub.conns)}
    return app
