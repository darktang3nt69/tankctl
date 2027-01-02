"""Load test on this PC: N simulated tanks and a hub that talks to all of them.
usage: python hub/dev_load.py sim [N]        the boards: one process, one port each from 20000
       python hub/dev_load.py hub [N]        the hub on :8080 with those N tanks, in a throwaway database
Localhost only; sign in with DEV_PASSWORD from dev.py."""
import asyncio, hashlib, hmac, pathlib, random, socket, sys, tempfile
import uvicorn
from dev import CONFIG, DEV_DEVICE_TOKEN as TOKEN, DEV_PASSWORD, ROOT    # dev.py puts hub/ and sim/ on sys.path

BASE = 20000

def tank_id(n): return f"tank{n + 1:03}"
def doc_for(n): return {**CONFIG, "device": {**CONFIG["device"], "id": tank_id(n)}}

def sim(count):
    from fastapi import FastAPI, Request
    from starlette.websockets import WebSocket, WebSocketDisconnect
    from device_sim import SimDevice
    import time
    app, devs = FastAPI(), []
    for n in range(count):
        d = SimDevice(tank_id(n), int(time.time()))
        d.put_config(doc_for(n))
        d.uptime_s = n % 60                                    # spread the 10 s samples instead of one burst
        d.sensor["water_temp"] = 24 + random.random() * 2
        devs.append(d)
    dev = lambda c: devs[c.scope["server"][1] - BASE]

    async def run():
        while True:
            t = time.perf_counter()
            for d in devs:
                d.sensor["water_temp"] = round(min(30, max(20, d.sensor["water_temp"] + random.uniform(-.02, .02))), 2)
                d.tick_once()
            for d in random.sample(devs, max(1, count // 100)):   # 1 % of tanks switch something every second
                d.set_override("light", {"state": random.choice(("on", "off")), "ttl_s": 60})
            await asyncio.sleep(max(0, 1 - (time.perf_counter() - t)))

    @app.get("/api/v1/info")
    def info(request: Request, nonce: str = ""):
        return {**dev(request).info(), "proof": hmac.new(TOKEN.encode(), f"tankctl-proof:{nonce}".encode(), hashlib.sha256).hexdigest()}
    @app.get("/api/v1/state")
    async def state(request: Request): return dev(request).state()
    @app.get("/api/v1/events")
    async def events(request: Request, since_seq: int = 0):
        d = dev(request); return {"boot_id": d.boot_id, "next_seq": d.seq + 1, "events": [e for e in d.events if e["seq"] > since_seq]}
    @app.get("/api/v1/history")
    async def history(request: Request): return {"boot_id": dev(request).boot_id, "period_s": 60, "samples": []}
    @app.post("/api/v1/relays/{name}/override")
    async def override(name: str, request: Request): return dev(request).set_override(name, await request.json())
    @app.delete("/api/v1/relays/{name}/override")
    async def cancel(name: str, request: Request):
        d = dev(request); ok = d.core.cancel_override(d.idx(name)); d.ov.pop(name, None); d.reeval(); return {"cancelled": ok}
    @app.websocket("/ws")
    async def ws(sock: WebSocket):
        await sock.accept()
        await sock.receive_json()
        d, q = dev(sock), asyncio.Queue()
        q.put = q.put_nowait                                   # SimDevice.broadcast calls put()
        d.subs.append(q)
        try:
            await sock.send_json({"v": 1, "type": "hello", "boot_id": d.boot_id, "data": {"info": d.info(), "state": d.state()}})
            while True: await sock.send_json(await q.get())
        except (WebSocketDisconnect, RuntimeError): pass
        finally: d.subs.remove(q)

    async def main():
        socks = []
        for n in range(count):
            s = socket.socket(); s.bind(("127.0.0.1", BASE + n)); socks.append(s)
        ticker = asyncio.create_task(run())
        ticker.add_done_callback(lambda t: t.cancelled() or t.exception() and print('boards stopped:', repr(t.exception()), flush=True))
        print(f"{count} boards on :{BASE}-{BASE + count - 1}", flush=True)
        await uvicorn.Server(uvicorn.Config(app, log_level="warning")).serve(sockets=socks)
        ticker.cancel()
    asyncio.run(main())

def hub(count):
    from app.config import canonical_hash
    from app.main import create_app
    from app.store import Store
    path = pathlib.Path(tempfile.mkdtemp(prefix="tankctl-load-")) / "hub.db"
    st = Store(str(path))
    for n in range(count):
        doc = {k: v for k, v in doc_for(n).items() if k != "rev"}
        st.add_tank(tank_id(n), f"Tank {n + 1:03}", f"http://127.0.0.1:{BASE + n}", TOKEN)
        st.add_rev(tank_id(n), 1, doc, canonical_hash(doc), "hub", "load test"); st.set_intent(tank_id(n), 1)
    st.db.close()
    print(f"database {path}", flush=True)
    uvicorn.run(create_app(str(path), admin_password=DEV_PASSWORD, static_dir=str(ROOT / "web" / "dist")), host="127.0.0.1", port=8080, log_level="warning")

if __name__ == "__main__":
    {"sim": sim, "hub": hub}[sys.argv[1]](int(sys.argv[2]) if len(sys.argv) > 2 else 500)
