"""New devices introduce themselves and wait, for as long as it takes, until a person accepts or rejects them.

Anyone who can reach the hub can ask, so nothing is connected to until someone signed in says yes."""
import asyncio, hashlib, hmac, re, time
from collections import deque
from fastapi import Request

MAX_PENDING = 20
NOTICE_EVERY_S = 600      # anyone can say hello: these notices must not use up the send budget real alerts share

def key(p): return hashlib.sha256(f"{p['token']} {p['address']}".encode()).hexdigest()[:16]    # what the person saw, so Accept cannot take something swapped in since

def register(app, hub, B, restoring, attempts, lan_address, connect, err, small_json):
    st = hub.store
    same = lambda a, b: hmac.compare_digest(a.encode(), b.encode())

    noticed = [0.0]

    @app.post(B + "/hello")
    async def hello(request: Request):
        b = await small_json(request)
        if b is None: return err(413, "too_large", "that request is too big")
        id, token, mac, fw = b.get("id"), b.get("token"), b.get("mac", ""), b.get("fw", "")
        if not (isinstance(id, str) and re.fullmatch(r"[\w-]{1,40}", id)): return err(422, "validation_failed", "bad id")
        if not (isinstance(token, str) and re.fullmatch(r"[!-~]{16,128}", token)): return err(422, "validation_failed", "token must be 16 to 128 characters")
        if not all(isinstance(v, str) and len(v) <= 32 for v in (mac, fw)): return err(422, "validation_failed", "bad mac or fw")
        address = lan_address(b.get("ip"), b.get("port", 80))
        if not address: return err(422, "validation_failed", "ip must be on the home network")
        t, p = st.tank(id), st.pending(id)
        if t and same(t["token"], token): return {"status": "accepted"}
        if p and same(p[0]["token"], token):
            if p[0]["state"] == "rejected": return {"status": "rejected"}
            st.put_pending(id, address, token, mac, fw, p[0]["created"]); return {"status": "pending"}
        source, now = request.client.host if request.client else "?", time.time()      # something new: that is what a flood looks like
        q = attempts.setdefault(("hello", source), deque())
        while q and now - q[0] > 60: q.popleft()
        if len(q) >= 10 or (not p and sum(x["state"] == "pending" for x in st.pending()) >= MAX_PENDING): return err(429, "rate_limited", "too many new devices; wait")
        q.append(now)
        st.put_pending(id, address, token, mac, fw, now)
        for old in [x for x in st.pending() if x["state"] == "rejected"][:-MAX_PENDING]: st.del_pending(old["id"])
        if now - noticed[0] < NOTICE_EVERY_S: return {"status": "pending"}
        noticed[0] = now
        n = {"kind": "firing", "tank_id": id, "tank_name": id, "message": "A new tank is waiting to be accepted.", "ts": int(now),
             "rule": {"id": 0, "name": "New tank", "type": "new_tank", "severity": "info", "notify_targets": None}}
        task = asyncio.create_task(hub.notifier.dispatch(n)); hub.tasks.add(task); task.add_done_callback(hub.tasks.discard)
        return {"status": "pending"}

    @app.get(B + "/pending")
    def pending():
        return {"pending": [{**{k: p[k] for k in ("id", "address", "mac", "fw", "created", "seen")}, "replaces": bool(st.tank(p["id"])), "key": key(p)} for p in st.pending() if p["state"] == "pending"]}

    @app.post(B + "/pending/{id}/accept")
    async def accept(id: str, request: Request):
        b = await request.json(); name = b.get("name")
        if not (isinstance(name, str) and name.strip()): return err(422, "validation_failed", "give the tank a name")
        async with restoring:
            p = st.pending(id)
            if not p or p[0]["state"] != "pending": return err(404, "unknown_device", "nothing is waiting under that id")
            p = p[0]
            if b.get("key") != key(p): return err(409, "changed", "that request changed since you looked at it; check it and accept again")
            await connect(id, name.strip(), p["address"], p["token"]); st.del_pending(id)
        return {"accepted": id}

    @app.delete(B + "/pending/{id}")
    def reject(id: str):
        if not st.pending(id): return err(404, "unknown_device", "nothing is waiting under that id")
        st.reject_pending(id); return {"rejected": id}
