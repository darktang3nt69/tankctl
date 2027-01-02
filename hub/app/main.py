import asyncio, contextlib, functools, gzip, hmac, ipaddress, json, logging, mimetypes, os, pathlib, re, shutil, sqlite3, tempfile, time
from urllib.parse import urlparse
from collections import deque
from fastapi import WebSocket, WebSocketDisconnect
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.background import BackgroundTask
from .store import Store
from . import webpush
from .conn import Conn
from .alerts.engine import Engine
from . import care, hello, ota, extras, tank_settings
from .alerts.rules import TYPES
from .notify import Notifier
from .bus import Bus
from .auth import sha, hash_pw, check_pw, new_token
from .config import canonical_hash, schema_errors
from .settings import problems

def err(status, code, msg, **details): return JSONResponse({"error": {"code": code, "message": msg, "details": details}}, status_code=status)

DISCORD_URL = re.compile(r"https://(?:discord|discordapp)\.com/api/webhooks/\d+/[\w-]+")

def create_app(db_path="tankctl-hub.db", backoff=(1, 2, 4, 8, 15, 30), offline_after_s=30.0, dead_after_s=45.0, tick_s=15.0, notify_retry=(1, 2, 4), admin_password=None, secure_cookie=False, session_ttl_s=7 * 86400, static_dir=None, backup_dir=None, firmware_dir=None, public_url=None):
    """Auth is enforced when an admin password is given or users already exist; otherwise the API is OPEN (logged loudly)."""
    hub = type("Hub", (), dict(store=Store(db_path), backoff=backoff, offline_after_s=offline_after_s, dead_after_s=dead_after_s, conns={}, tasks=set(), bus=Bus()))()
    if admin_password and hub.store.user_pw("admin") is None: hub.store.set_user("admin", hash_pw(admin_password))
    auth_on = hub.store.has_users()
    if not auth_on: logging.getLogger("hub").warning("AUTH DISABLED: no users; set HUB_ADMIN_PASSWORD")
    attempts = {}
    restoring = asyncio.Lock()                                  # anything that swaps tank connections takes this: two at once would orphan them
    hub.engine, hub.notifier = Engine(hub.store), Notifier(hub.store, retry=notify_retry)
    if not hub.store.rules():                                   # v1-parity defaults (06 §7.1)
        for name, type_, sev in (("Tank offline", "device_offline", "critical"), ("Connection fault", "connection_fault", "critical"),
                                 ("Water temperature", "temp_range", "warning"), ("Sensor invalid", "sensor_invalid", "warning"),
                                 ("Cutoff tripped", "cutoff_tripped", "critical"), ("Time untrusted", "time_untrusted", "warning"),
                                 ("Config invalid", "config_invalid", "warning")):
            hub.store.add_rule(name, type_, None, {}, sev)

    def evaluate(c):
        if c.pub_status != c.status:
            c.pub_status = c.status; hub.bus.publish(c.id, "tank_status", {"status": c.status})
        if c.pub_drift != c.drift:
            c.pub_drift = c.drift; hub.bus.publish(c.id, "drift", {"drift": c.drift})
        notices = hub.engine.evaluate(c.id, {"status": c.status, "state": c.state}, time.time())
        for n in hub.engine.ui: hub.bus.publish(n["tank_id"], "alert_firing" if n["kind"] == "firing" else "alert_resolved", {k: n[k] for k in ("rule", "subject", "message")})
        hub.engine.ui.clear()
        for n in notices:
            t = asyncio.create_task(hub.notifier.dispatch(n)); hub.tasks.add(t); t.add_done_callback(hub.tasks.discard)
    hub.evaluate = evaluate

    def daily_backup():                                        # 06 §11; Longhorn's job copies the whole volume off-node
        if not backup_dir: return
        try: hub.store.backup(backup_dir, time.strftime("%Y%m%d"))
        except Exception: logging.getLogger("hub").exception("backup failed")

    def daily():                                                 # once a day (and at start): backup, then drop samples older than the retention setting
        daily_backup()
        hub.store.prune_events()
        days, own, now = hub.store.get_settings()["retention_days"], hub.store.retention_overrides(), time.time()
        if days: hub.store.prune_samples(now - days * 86400, skip=tuple(own))             # tanks with their own retention are done below
        for tank, d in own.items():
            if d: hub.store.prune_samples(now - d * 86400, tank_id=tank)
    hub.daily = daily

    async def retry_saves():                                    # settings the tank would not take yet (asleep, or its hourly limit)
        for c in list(hub.conns.values()):
            i = hub.store.intent(c.id)
            if c.streaming and not c.fault and i and i["state"] == "pending":
                try:
                    async with c.lock: await c.reconcile()
                except Exception: logging.getLogger("hub").exception("retry failed for %s", c.id)
    hub.retry_saves = retry_saves

    async def tick():                                           # time-based transitions (for_s, offline), 06 §7.2
        day = time.strftime("%Y%m%d")
        while True:
            await asyncio.sleep(tick_s)
            try:
                if day != (day := time.strftime("%Y%m%d")): daily()
                hub.care_tick(); hub.ota_tick(); await retry_saves()
            except Exception: logging.getLogger("hub").exception("tick failed")
            for c in list(hub.conns.values()):
                try: evaluate(c)
                except Exception: logging.getLogger("hub").exception("alert check failed for %s", c.id)    # one bad rule or tank must not stop offline detection for all

    @contextlib.asynccontextmanager
    async def lifespan(app):
        resend = asyncio.create_task(hub.notifier.resend()); hub.tasks.add(resend); resend.add_done_callback(hub.tasks.discard)
        for t in hub.store.tanks(): hub.conns[t["id"]] = c = Conn(hub, t); c.catch_up = True; c.start()
        hub.ota_boot(); hub.care_boot()
        hub.care_tick()                                     # a maintenance window that was open before a restart
        daily()
        ticker = asyncio.create_task(tick())
        yield
        ticker.cancel()
        for c in hub.conns.values(): await c.stop()

    started = time.time()
    app = FastAPI(lifespan=lifespan); app.state.hub = hub
    B = "/api/v1"
    SAFE = ("GET", "HEAD", "OPTIONS")
    HARDEN = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
              "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'"}      # no framing: a sibling site on the same domain could otherwise click for you

    @app.middleware("http")
    async def guard(request: Request, call_next):
        p = request.url.path
        if not auth_on or not p.startswith(B) or p in (B + "/auth/login", B + "/announce", B + "/hello"): return await call_next(request)     # announce checks the device's own token
        a = request.headers.get("authorization", "")
        if a.startswith("Bearer hub_"):
            if hub.store.token_ok(sha(a[7:])): request.state.user, request.state.csrf, request.state.sid = "token", None, None; return await call_next(request)
            return err(401, "unauthorized", "bad token")
        sid = sha(request.cookies.get("tc_session", "")); s = hub.store.session(sid)
        if not s: return err(401, "unauthorized", "login required")
        if request.method not in SAFE and not hmac.compare_digest(request.headers.get("x-tankctl-csrf", "").encode(), s["csrf"].encode()): return err(403, "csrf", "missing or wrong X-TankCtl-CSRF")
        request.state.user, request.state.csrf, request.state.sid = s["user"], s["csrf"], sid
        return await call_next(request)

    # registered after guard, so it is the outermost layer and also covers the guard's own refusals
    @app.middleware("http")
    async def harden(request: Request, call_next):
        r = await call_next(request)
        for k, v in HARDEN.items(): r.headers.setdefault(k, v)
        return r

    async def small_json(request, cap=4096):
        """The body of a route that needs no login, or None if too big: it is never buffered beyond the cap."""
        body = b""
        async for chunk in request.stream():
            body += chunk
            if len(body) > cap: return None
        return json.loads(body)

    def still_allowed(request):
        """Asked again once a slow body has arrived: signing out must also stop a request that was already open."""
        if not auth_on: return True
        if request.state.sid: return bool(hub.store.session(request.state.sid))
        return hub.store.token_ok(sha(request.headers.get("authorization", "")[7:]))
    gone = lambda: err(401, "unauthorized", "login required")

    # -- auth -----------------------------------------------------------------------------------------------------
    @app.post(B + "/auth/login")
    async def login(request: Request):
        b, ip, now = await small_json(request), request.client.host if request.client else "?", time.time()
        if b is None: return err(413, "too_large", "that request is too big")
        q = attempts.setdefault(ip, deque())
        while q and now - q[0] > 60: q.popleft()
        if len(q) >= 5: return err(429, "rate_limited", "too many login attempts; wait a minute")
        stored = hub.store.user_pw(b.get("name", ""))
        if not stored or not check_pw(b.get("password", ""), stored): q.append(now); return err(401, "bad_credentials", "wrong name or password")
        tok, csrf = new_token(), new_token()
        hub.store.add_session(sha(tok), b["name"], csrf, now + session_ttl_s)
        r = JSONResponse({"user": b["name"], "csrf": csrf})
        r.set_cookie("tc_session", tok, httponly=True, samesite="lax", secure=secure_cookie, max_age=session_ttl_s); return r
    @app.post(B + "/auth/logout")
    def logout(request: Request):
        if request.state.sid: hub.store.del_session(request.state.sid)
        r = JSONResponse({"ok": True}); r.delete_cookie("tc_session"); return r
    @app.get(B + "/auth/me")
    def me(request: Request):
        user, csrf = (request.state.user, request.state.csrf) if auth_on else (None, None)
        return {"user": user, "csrf": csrf, "setup_skipped": hub.store.setup_skipped(user or "")}
    @app.post(B + "/auth/setup-skipped")
    def skip_setup(request: Request):
        hub.store.skip_setup((request.state.user if auth_on else None) or ""); return {"ok": True}
    @app.post(B + "/auth/password")
    async def password(request: Request):
        b, u, now = await request.json(), request.state.user, time.time()
        q = attempts.setdefault(("password", u), deque())
        while q and now - q[0] > 60: q.popleft()
        if len(q) >= 5: return err(429, "rate_limited", "too many attempts; wait a minute")
        if not check_pw(b.get("old", ""), hub.store.user_pw(u) or ""): q.append(now); return err(401, "bad_credentials", "wrong current password")
        if len(b.get("new", "")) < 8: return err(422, "validation_failed", "new password must be at least 8 characters")
        hub.store.set_user(u, hash_pw(b["new"])); hub.store.del_user_sessions(u); return {"ok": True}
    @app.post(B + "/auth/logout-all")
    def logout_all(request: Request):
        hub.store.del_user_sessions(request.state.user)
        r = JSONResponse({"ok": True}); r.delete_cookie("tc_session"); return r
    @app.post(B + "/auth/tokens", status_code=201)
    async def make_token(request: Request):
        name = (await request.json()).get("name")
        if not isinstance(name, str) or not re.fullmatch(r"[\w-]{1,40}", name): return err(422, "validation_failed", "name must be 1-40 letters, numbers, dashes or underscores")
        if not still_allowed(request): return gone()
        if name in hub.store.tokens(): return err(409, "exists", "a token with that name exists already")      # replacing it would silently kill the old one
        tok = new_token("hub_"); hub.store.add_token(name, sha(tok)); return {"name": name, "token": tok}   # shown once
    @app.get(B + "/auth/tokens")
    def list_tokens(): return {"tokens": hub.store.tokens()}
    @app.delete(B + "/auth/tokens/{name}")
    def del_token(name: str): hub.store.del_token(name); return {"deleted": name}

    # -- browser WS (06 §10) --------------------------------------------------------------------------------------
    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        await sock.accept()
        origin = sock.headers.get("origin")
        if origin and urlparse(origin).netloc != sock.headers.get("host"): await sock.close(4403); return
        signed_in = lambda: not auth_on or hub.store.session(sha(sock.cookies.get("tc_session", "")))
        if not signed_in(): await sock.close(4401); return
        c = hub.bus.add()
        try:
            await sock.send_json({"v": 1, "type": "hello", "data": {"tanks": [v for _, v in views()]}})
            recv = asyncio.create_task(sock.receive_json())
            while not c.dead:
                waiter = asyncio.create_task(c.ev.wait())
                done, _ = await asyncio.wait({recv, waiter}, timeout=30, return_when=asyncio.FIRST_COMPLETED)
                if not signed_in(): waiter.cancel(); await sock.close(4401); break     # logout, password change or expiry
                if recv in done:
                    m = recv.result(); recv = asyncio.create_task(sock.receive_json())
                    if m.get("op") == "ping": c.q.append({"v": 1, "type": "pong"}); c.ev.set()
                    elif m.get("op") == "sub": c.tanks = set(m.get("tanks") or []) or None
                if waiter in done:
                    c.ev.clear()
                    while c.q: await sock.send_json(c.q.popleft())
                else: waiter.cancel()
        except WebSocketDisconnect: pass
        finally:
            hub.bus.remove(c)
            if recv: recv.cancel()

    def conn_or_404(id):
        c = hub.conns.get(id)
        if not c: raise KeyError(id)
        return c
    @app.exception_handler(AttributeError)
    @app.exception_handler(TypeError)
    @app.exception_handler(OverflowError)
    async def _bad_shape(_, e): logging.getLogger("hub").warning("bad request body: %r", e); return err(422, "validation_failed", "the request body has the wrong shape")
    @app.exception_handler(KeyError)
    async def _nf(_, e): return err(404, "unknown_tank", f"no tank {e.args[0]}")

    def describe(c, photo, proven): return {"id": c.id, "name": c.tank["name"], "address": c.tank["address"], "status": c.status, "last_seen": c.last_seen, "drift": c.drift, "photo": photo, "proven": proven}
    def view(c): return describe(c, hub.store.photo_ts(c.id), hub.store.proven(c.id))
    def views():                                                # all of them with two queries, not two each
        photos, proven = hub.store.photo_times(), hub.store.all_proven()
        return [(c, describe(c, photos.get(c.id), c.id in proven)) for c in list(hub.conns.values())]

    @app.post(B + "/tanks", status_code=201)
    async def add_tank(request: Request):
        b = await request.json()
        if not re.fullmatch(r"[\w-]{1,40}", str(b.get("id", ""))): return err(422, "validation_failed", "id must be 1-40 letters, numbers, dashes or underscores")
        if not re.fullmatch(r"https?://\S+", str(b.get("address", ""))): return err(422, "validation_failed", "address must start with http:// or https://")
        if not b.get("token"): return err(422, "validation_failed", "token is required")
        if b["id"] in hub.conns: return err(409, "exists", "tank already registered")
        hub.store.add_tank(b["id"], b.get("name") or b["id"], b["address"], b["token"])
        hub.conns[b["id"]] = c = Conn(hub, hub.store.tank(b["id"])); c.start(); return view(c)
    @app.get(B + "/tanks")
    def tanks(request: Request):
        body = json.dumps({"tanks": [{**v, "state": c.state} for c, v in views()]}).encode()      # made here: FastAPI would copy every value first
        if "gzip" not in request.headers.get("accept-encoding", ""): return Response(body, media_type="application/json")
        return Response(gzip.compress(body, 3), media_type="application/json", headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"})     # many tanks are alike: about 25 times smaller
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
        return JSONResponse({"rev": rev, "state": state, **({"errors": errors} if errors else {}), **({"reason": c.why_pending} if state == "pending" and c.why_pending else {})}, status_code={"applied": 200, "pending": 202, "rejected": 422}[state])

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

    care.register(app, hub, B, conn_or_404, err)
    extras.register(app, hub, B, conn_or_404, err)
    tank_settings.register(app, hub, B, err)

    # -- device commands (proxied through the tank's lock) ----------------------------------------------------------
    async def proxy(c, method, path, **kw):
        async with c.lock:
            try: r = await c.call(method, path, **kw); body = r.json()
            except Exception: return err(503, "device_unreachable", f"{c.id} is {c.status}")           # also a firmware too old to know the route (no JSON)
        return JSONResponse(body, status_code=r.status_code)
    @app.post(B + "/tanks/{id}/relays/{name}/override")
    async def override(id: str, name: str, request: Request): return await proxy(conn_or_404(id), "POST", f"/relays/{name}/override", json=await request.json())
    @app.delete(B + "/tanks/{id}/relays/{name}/override")
    async def cancel(id: str, name: str): return await proxy(conn_or_404(id), "DELETE", f"/relays/{name}/override")
    @app.post(B + "/tanks/{id}/relays/{name}/rearm")
    async def rearm(id: str, name: str): return await proxy(conn_or_404(id), "POST", f"/relays/{name}/rearm")
    @app.post(B + "/tanks/{id}/feeder")
    async def feeder(id: str):
        c = conn_or_404(id)
        if hub.feeding_paused(id): return err(409, "maintenance", "feeding is paused during maintenance")
        return await proxy(c, "POST", "/feeder")
    @app.post(B + "/tanks/{id}/pintest")                       # try wiring before it is saved (04 "Trying a pin")
    async def pintest(id: str, request: Request):
        b = await request.json(); c = conn_or_404(id)
        if b.get("type") == "feeder" and hub.feeding_paused(id): return err(409, "maintenance", "feeding is paused during maintenance")
        return await proxy(c, "POST", "/test", json=b)
    @app.post(B + "/tanks/{id}/reboot")
    async def reboot(id: str): return await proxy(conn_or_404(id), "POST", "/reboot")
    ota.register(app, hub, B, pathlib.Path(firmware_dir) if firmware_dir else None, public_url, conn_or_404, proxy, err)

    @app.patch(B + "/tanks/{id}")
    async def edit_tank(id: str, request: Request):
        b = await request.json(); conn_or_404(id)
        for k in ("name", "address", "token"):
            if k in b and not (isinstance(b[k], str) and b[k].strip()): return err(422, "validation_failed", f"{k} must be some text")
        if "address" in b and not re.fullmatch(r"https?://\S+", b["address"]): return err(422, "validation_failed", "address must start with http:// or https://")
        async with restoring:                                       # same lock as restore: both swap connections
            old = hub.conns.pop(id, None)
            if old: await old.stop()
            hub.store.update_tank(id, **{k: b[k] for k in ("name", "address", "token") if k in b})
            if t := hub.store.tank(id): hub.conns[id] = c = Conn(hub, t); c.start()
        return view(hub.conns[id]) if id in hub.conns else err(404, "unknown_tank", f"no tank {id}")

    def lan_address(ip, port):
        """http://ip[:port] for a home-network IPv4 address, else None. Tokens are sent wherever this points."""
        try:
            if not isinstance(ip, str): return None
            a = ipaddress.IPv4Address(ip)
        except ValueError: return None
        if not a.is_private or a.is_loopback or a.is_link_local or a.is_unspecified or type(port) is not int or not 0 < port < 65536: return None
        return f"http://{a}" + ("" if port == 80 else f":{port}")

    async def connect(id, name, address, token):
        """Add a tank, or point an existing one at a new address and token. Call with `restoring` held."""
        if old := hub.conns.pop(id, None): await old.stop()
        if hub.store.tank(id): hub.store.update_tank(id, name=name, address=address, token=token)
        else: hub.store.add_tank(id, name, address, token)
        hub.conns[id] = c = Conn(hub, hub.store.tank(id)); c.start()
    hello.register(app, hub, B, restoring, attempts, lan_address, connect, err, small_json)

    @app.post(B + "/announce")
    async def announce(request: Request):
        """A device reporting its current address, proved with its own token (04 §1). The hub follows it."""
        b, src, now = await small_json(request), request.client.host if request.client else "?", time.time()
        if b is None: return err(413, "too_large", "that request is too big")
        q = attempts.setdefault(("announce", src), deque())
        while q and now - q[0] > 60: q.popleft()
        if len(q) >= 20: return err(429, "rate_limited", "too many failed reports; wait a minute")
        t, a = hub.store.tank(str(b.get("id", ""))), request.headers.get("authorization", "")
        if not (t and a.startswith("Bearer ") and hmac.compare_digest(a[7:].encode(), t["token"].encode())):
            q.append(now); return err(401, "unauthorized", "unknown tank or wrong token")
        address = lan_address(b.get("ip"), b.get("port", 80))
        if not address: return err(422, "validation_failed", "ip and port must be an address on the home network")
        async with restoring:
            t = hub.store.tank(t["id"])
            if not t or t["address"] == address: return {"address": address, "changed": False}
            old = hub.conns.pop(t["id"], None)
            if old: await old.stop()
            hub.store.update_tank(t["id"], address=address)
            hub.store.add_event(t["id"], 0, None, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "address_changed", {"from": t["address"], "to": address}, "hub")
            hub.conns[t["id"]] = c = Conn(hub, hub.store.tank(t["id"])); c.start()
        hub.bus.publish(t["id"], "tank_address", {"address": address})
        return {"address": address, "changed": True}

    NOTE_KINDS = ("water_test", "water_change", "feeding", "filter_clean", "dosing", "maintenance", "other")
    WATER = {"ph": 14, "ammonia": 100, "nitrite": 100, "nitrate": 1000}       # the largest value that makes sense
    @app.post(B + "/tanks/{id}/notes", status_code=201)
    async def add_note(id: str, request: Request):
        b = await request.json(); conn_or_404(id); text = b.get("text", "")
        if b.get("kind") not in NOTE_KINDS: return err(422, "validation_failed", f"kind must be one of {list(NOTE_KINDS)}")
        if not isinstance(text, str) or len(text) > 200: return err(422, "validation_failed", "text must be at most 200 characters")
        values = b.get("values", {})
        if not isinstance(values, dict) or not all(k in WATER and type(v) in (int, float) and 0 <= v <= WATER[k] for k, v in values.items()):
            return err(422, "validation_failed", f"values must be numbers for {list(WATER)}")
        if (b["kind"] == "water_test") != bool(values): return err(422, "validation_failed", "a water test needs at least one value, and only a water test has them")
        hub.store.add_event(id, 0, None, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "note", {"kind": b["kind"], "text": text.strip(), **values}, "user")
        return {"added": True}
    @app.delete(B + "/tanks/{id}/notes/{event_id}")
    def del_note(id: str, event_id: int): conn_or_404(id); hub.store.del_note(id, event_id); return {"deleted": event_id}

    # -- history / events ---------------------------------------------------------------------------------------------
    @app.get(B + "/tanks/{id}/history")
    def history(id: str, frm: float = 0, to: float = 2**62, limit: int = 2000, step: int = 1):
        conn_or_404(id); return {"samples": hub.store.samples(id, frm, to, limit, step)}
    @app.get(B + "/tanks/{id}/events")
    def events(id: str, limit: int = 100, type: str | None = None):
        conn_or_404(id); return {"events": hub.store.events(id, limit, type)}

    # -- alerts / notify ------------------------------------------------------------------------------------------------
    def rule_body(b, patch=False):
        if not patch or "type" in b:
            if b.get("type") not in TYPES: return None, err(422, "validation_failed", f"type must be one of {list(TYPES)}")
        if "severity" in b and b["severity"] not in ("info", "warning", "critical"): return None, err(422, "validation_failed", "bad severity")
        t = b.get("notify_targets")
        if t is not None and not (isinstance(t, list) and all(isinstance(i, int) and not isinstance(i, bool) for i in t)): return None, err(422, "validation_failed", "notify_targets must be a list of target ids")
        if "params" in b and not (isinstance(b["params"], dict) and all(isinstance(v, bool) if k == "notify_on_resolve" else (v is None and k in ("min_c", "max_c", "min", "max")) or (isinstance(v, (int, float)) and not isinstance(v, bool)) for k, v in b["params"].items())):
            return None, err(422, "validation_failed", "params must be an object of numbers")
        return b, None
    @app.get(B + "/alerts/rules")
    def rules(): return {"rules": hub.store.rules()}
    @app.post(B + "/alerts/rules", status_code=201)
    async def add_rule(request: Request):
        b, e = rule_body(await request.json())
        if e: return e
        if b.get("tank_id") is not None:
            if not hub.store.tank(b["tank_id"]): return err(422, "validation_failed", "unknown tank")
            if any(r["tank_id"] == b["tank_id"] and r["type"] == b["type"] for r in hub.store.rules()): return err(409, "rule_exists", "this tank already has its own rule of that type")
        rid = hub.store.add_rule(b.get("name", b["type"]), b["type"], b.get("tank_id"), b.get("params", {}), b.get("severity", "warning"), b.get("cooldown_s", 600), b.get("notify_targets"))
        if b.get("enabled") is False: hub.store.update_rule(rid, enabled=False)                # a tank can start with the alert switched off
        return {"id": rid}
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
    @app.get(B + "/push/key")
    def push_key(): return {"key": webpush.b64(webpush.point(webpush.load(hub.store.vapid_key())))}
    @app.get(B + "/notify/targets")
    def targets(): return {"targets": hub.store.targets()}
    @app.post(B + "/notify/targets", status_code=201)
    async def add_target(request: Request):
        b = await request.json()
        if b.get("kind") not in ("ntfy", "webhook", "discord", "webpush"): return err(422, "validation_failed", "kind must be ntfy, discord, webhook or webpush")
        if b["kind"] == "webpush":
            if not webpush.valid(b.get("config")): return err(422, "validation_failed", "config must be a browser's push subscription")
            b["config"] = {"endpoint": b["config"]["endpoint"], "keys": {k: b["config"]["keys"][k] for k in ("p256dh", "auth")}}
        if b["kind"] == "discord" and not DISCORD_URL.match(str((b.get("config") or {}).get("url", ""))): return err(422, "validation_failed", "config.url must be a Discord webhook address")
        if any(t["kind"] == b["kind"] and t["config"] == b["config"] for t in hub.store.targets()): return err(409, "exists", "that destination is already added")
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

    # -- settings / data / about ----------------------------------------------------------------------------------------
    @app.get(B + "/settings")
    def get_settings(): return hub.store.get_settings()
    @app.put(B + "/settings")
    async def put_settings(request: Request):
        b = await request.json(); bad = problems(b)
        if bad: return err(422, "validation_failed", "settings rejected", fields=bad)
        hub.store.set_settings(b); return hub.store.get_settings()
    @app.post(B + "/data/prune")
    async def prune(request: Request):
        days = (await request.json()).get("days")
        if not (isinstance(days, int) and not isinstance(days, bool) and days >= 1): return err(422, "validation_failed", "days must be a whole number, 1 or more")
        return {"deleted": hub.store.prune_samples(time.time() - days * 86400)}
    @app.get(B + "/about")
    def about():
        last = max(backup_dir.glob("hub-*.db"), default=None) if backup_dir else None
        return {"version": os.environ.get("TANKCTL_VERSION", "dev"), "uptime_s": int(time.time() - started), "db_bytes": os.path.getsize(db_path) if db_path != ":memory:" else 0,
                "tanks": len(hub.conns), **hub.store.stats(),
                "backup": {"latest": last.name if last else None, "at": last.stat().st_mtime if last else None, "count": len(list(backup_dir.glob("hub-*.db"))) if backup_dir else 0}}
    SAFE_NAME = re.compile(r"(?:hub-\d{8}|before-restore-\d{8}-\d{6})\.db")
    def backup_files(): return sorted((f for f in backup_dir.glob("*.db") if SAFE_NAME.fullmatch(f.name)), key=lambda f: f.stat().st_mtime, reverse=True) if backup_dir else []
    @app.get(B + "/backups")
    def list_backups(): return {"backups": [{"name": f.name, "at": f.stat().st_mtime, "bytes": f.stat().st_size} for f in backup_files()]}

    async def do_restore(src):
        async with restoring:
            try: hub.store.check(src)
            except ValueError as e: return err(422, "invalid_backup", str(e))
            if backup_dir:                                          # keep what is there now, so a wrong restore can be undone from the list
                hub.store.snapshot(backup_dir / time.strftime("before-restore-%Y%m%d-%H%M%S.db"))
            old = list(hub.conns.values()); hub.conns.clear()
            for c in old: await c.stop()
            try: hub.store.restore(src)
            except sqlite3.Error: return err(422, "invalid_backup", "This backup could not be restored; nothing was changed.")
            finally:
                for t in hub.store.tanks(): hub.conns[t["id"]] = c = Conn(hub, t); c.start()
            if backup_dir:                                          # prune only after success, and never the file just used
                for f in sorted(backup_dir.glob("before-restore-*.db"))[:-3]:
                    if f != src: f.unlink(missing_ok=True)
        return {"restored": True, "tanks": len(hub.conns)}
    @app.post(B + "/restore")
    async def restore_upload(request: Request):
        cap = 256 * 2**20
        if int(request.headers.get("content-length") or 0) > cap: return err(413, "too_large", "That file is too big to be a TankCtl backup.")
        with tempfile.TemporaryDirectory() as d:
            f, n = pathlib.Path(d) / "upload.db", 0
            with f.open("wb") as out:
                async for chunk in request.stream():                # to disk as it arrives, so a huge upload cannot fill memory
                    n += len(chunk)
                    if n > cap: return err(413, "too_large", "That file is too big to be a TankCtl backup.")
                    out.write(chunk)
            if not still_allowed(request): return gone()
            return await do_restore(f)
    @app.post(B + "/backups/{name}/restore")
    async def restore_named(name: str):
        f = next((f for f in backup_files() if f.name == name), None)
        return await do_restore(f) if f else err(404, "unknown_backup", "no such backup")

    @app.get(B + "/backup/download")
    def download():
        tmp = tempfile.mkdtemp(); out = hub.store.backup(tmp, "download")      # fresh online copy in its own folder, so the daily backups are untouched
        return FileResponse(out, filename=time.strftime("tankctl-%Y%m%d-%H%M.db"), media_type="application/octet-stream", background=BackgroundTask(shutil.rmtree, tmp, True))

    @app.get("/healthz")
    def healthz(): return {"ok": True, "tanks": len(hub.conns)}
    if static_dir and (root := pathlib.Path(static_dir).resolve()).is_dir():          # 07 §1.6, registered last so /api and /ws win
        @functools.lru_cache(maxsize=32)
        def packed(f): return gzip.compress(f.read_bytes())                                 # hashed names never change content, so once per file is enough
        @app.get("/{path:path}")
        def spa(path: str, request: Request):
            if path == "api" or path.startswith("api/"): return err(404, "not_found", "no such endpoint")
            f = (root / path).resolve()
            if not (f.is_file() and f.is_relative_to(root)): f = root / "index.html"
            hashed = f.parent.name == "assets"
            headers = {"Cache-Control": "public, max-age=31536000, immutable" if hashed else "no-cache"}
            if hashed and f.suffix in (".js", ".css"):                                     # only the public build files: not the API, backups or firmware
                headers["Vary"] = "Accept-Encoding"
                accept, br = request.headers.get("accept-encoding", ""), f.with_name(f.name + ".br")        # .br: made by the web build, about a sixth smaller again
                if "br" in accept and br.is_file(): return FileResponse(br, media_type=mimetypes.guess_type(f.name)[0], headers=headers | {"Content-Encoding": "br"})
                if "gzip" in accept: return Response(packed(f), media_type=mimetypes.guess_type(f.name)[0], headers=headers | {"Content-Encoding": "gzip"})
            return FileResponse(f, headers=headers)
    return app
