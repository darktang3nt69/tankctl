"""Firmware images and over-the-air updates, one tank at a time (04 §12, 06 §8).

The device is what enforces the signature: it verifies it against the key compiled into it before booting an image.
ponytail: the hub only checks the signature's shape (no release key exists yet); verify here too once it does.
ponytail: no canary or waves; add them when there is more than a tank or two."""
import asyncio, base64, binascii, hashlib, json, re, secrets, time
from fastapi import Request
from fastapi.responses import FileResponse

CAP = 4 * 2**20                                               # an ESP32 app partition is under 2 MB
VERSION = re.compile(r"\d+\.\d+\.\d+(?:[-+][\w.]{1,16})?")

def number(v): return tuple(map(int, re.match(r"(\d+)\.(\d+)\.(\d+)", v).groups()))       # 3.0.10 is after 3.0.2

def older(target, current):
    """True if installing `target` over `current` goes backwards (or sideways), which the device refuses unless forced."""
    return bool(current and VERSION.fullmatch(current)) and target != current and number(target) <= number(current)

GIVE_UP_S = 900                                                # 06 §8.2: no result in 15 minutes is a failure
KEEP = 3                                                      # the newest three (n, n-1, n-2) stay, so there is something to roll back to

def register(app, hub, B, folder, public_url, conn_or_404, proxy, err):
    st = hub.store
    path = lambda version: folder / f"{version}.bin"

    def kept():
        """Versions a delete must not take by accident: the newest KEEP by number, and whatever a tank is running."""
        newest = sorted((f["version"] for f in st.firmware()), key=number, reverse=True)[:KEEP]
        return set(newest) | {(c.state or {}).get("fw") for c in hub.conns.values()}

    @app.get(B + "/firmware")
    def images():
        keep = kept()
        return {"firmware": [{**{k: v for k, v in f.items() if k not in ("token", "sig")}, "kept": f["version"] in keep} for f in st.firmware()]}

    @app.post(B + "/firmware", status_code=201)
    async def upload(request: Request, version: str = "", notes: str = ""):
        if folder is None: return err(422, "no_storage", "this hub has nowhere to keep firmware")
        if not VERSION.fullmatch(version): return err(422, "validation_failed", "version must look like 3.0.1")
        if len(notes) > 500: return err(422, "validation_failed", "notes must be at most 500 characters")
        sig = request.headers.get("x-firmware-signature", "").strip()
        try: ok = len(base64.b64decode(sig, validate=True)) == 64
        except binascii.Error: ok = False
        if not ok: return err(422, "validation_failed", "a signature is required (base64, 64 bytes)")
        if st.firmware(version): return err(409, "exists", f"version {version} is already uploaded")
        data = bytearray()
        async for chunk in request.stream():
            data += chunk
            if len(data) > CAP: return err(413, "too_large", "that file is too big to be tank firmware")
        if data[:1] != b"\xe9": return err(422, "validation_failed", "this is not an ESP32 firmware image (.bin)")
        folder.mkdir(parents=True, exist_ok=True); path(version).write_bytes(data)
        st.add_firmware(version, len(data), hashlib.sha256(data).hexdigest(), sig, secrets.token_urlsafe(16), time.time(), notes.strip())
        return {"version": version}

    @app.get(B + "/firmware/history")
    def history(): return {"history": st.ota_history()}

    @app.delete(B + "/firmware/{version}")
    def delete(version: str, force: bool = False):
        if not st.firmware(version): return err(404, "unknown_firmware", "no such version")
        if not force and version in kept(): return err(409, "kept", f"{version} is kept for rollback")
        st.del_firmware(version)
        if folder: path(version).unlink(missing_ok=True)
        return {"deleted": version}

    @app.get("/fw/{version}/{token}/tankctl-esp32.bin")        # no login: the device has none; the address is unguessable and the image is signed
    def download(version: str, token: str):
        f = st.firmware(version)
        if not f or not secrets.compare_digest(f[0]["token"], token) or not path(version).is_file(): return err(404, "not_found", "no such firmware")
        return FileResponse(path(version), media_type="application/octet-stream")

    now_iso = lambda: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    log = lambda id, type, data: st.add_event(id, 0, None, now_iso(), type, data, "hub")
    WHY = {"refused": "the tank refused it", "no_answer": "the tank did not answer", "rolled_back": "the new firmware failed its check and the tank went back", "timed_out": "no confirmation in 15 minutes"}

    def finish(id, d, state, detail=""):
        """Record the end of an update and tell the notification targets."""
        d.update(state=state, detail=detail, done=time.time()); st.set_ota_status(id, d)
        ok = state == "installed"
        log(id, "ota_confirmed" if ok else "ota_failed", {"version": d["version"], **({} if ok else {"reason": detail or WHY[state]})})
        t = st.tank(id) or {}
        n = {"kind": "resolved" if ok else "firing", "tank_id": id, "tank_name": t.get("name") or id, "ts": int(time.time()),
             "message": f"Firmware {d['version']} is installed." if ok else f"Firmware {d['version']} was not installed: {detail or WHY[state]}.",
             "rule": {"id": 0, "name": "Firmware update", "type": "ota", "severity": "info" if ok else "warning", "notify_targets": None}}
        task = asyncio.create_task(hub.notifier.dispatch(n)); hub.tasks.add(task); task.add_done_callback(hub.tasks.discard)

    booted = time.time()
    def boot():
        """A restart cut an update off while it was being sent: we cannot know if it arrived, so do not leave it "sending"."""
        for t in st.tanks():
            d = st.ota_status(t["id"])
            if d and d["state"] == "sending": st.set_ota_status(t["id"], {**d, "state": "no_answer", "detail": "the hub restarted while sending it", "done": time.time()})
    hub.ota_boot = boot

    def settle(id):
        """Where this tank's last update stands now. The version the tank reports is the proof it was installed."""
        d = st.ota_status(id)
        if not d or d["state"] not in ("acknowledged", "no_answer"): return d          # no_answer: the request may still have arrived
        c = hub.conns.get(id)
        if c and (c.state or {}).get("fw") == d["version"]: finish(id, d, "installed")
        elif d["state"] == "acknowledged":
            if st.last_event_id(id, "ota_rolled_back") > d["after"]: finish(id, d, "rolled_back")
            elif time.time() - d["sent"] > GIVE_UP_S and ((c and c.state) or time.time() - booted > 120): finish(id, d, "timed_out")     # just restarted: hear the tank first
        return d

    def tick():
        for t in st.tanks(): settle(t["id"])
    hub.ota_tick = tick

    @app.get(B + "/firmware/status")
    async def status(): return {"tanks": {t["id"]: d for t in st.tanks() if (d := settle(t["id"]))}}

    @app.post(B + "/tanks/{id}/ota")
    async def start(id: str, request: Request):
        version = str((await request.json()).get("version", "")); c = conn_or_404(id); f = st.firmware(version)
        if not f: return err(404, "unknown_firmware", "no such version")
        if (last := settle(id)) and last["state"] == "acknowledged": return err(409, "busy", f"already installing {last['version']}")
        f = f[0]; base = (public_url or str(request.base_url)).rstrip("/")
        back = older(version, (c.state or {}).get("fw"))
        d = {"version": version, "state": "sending", "detail": "", "sent": time.time(), "done": None, "after": st.last_event_id(id, "ota_rolled_back")}
        st.set_ota_status(id, d); log(id, "ota_started", {"version": version, "rollback": back})
        if back: st.forget_proof(id)          # the older firmware may not know how to prove itself
        res = await proxy(c, "POST", "/ota", headers={"X-Force": "1"} if back else None, json={"version": version, "url": f"{base}/fw/{version}/{f['token']}/tankctl-esp32.bin", "size": f["size"], "sha256": f["sha256"], "sig": f["sig"]})
        if res.status_code < 300:
            d["state"] = "acknowledged"; st.set_ota_status(id, d); log(id, "ota_ack", {"version": version})
        elif res.status_code == 503: finish(id, d, "no_answer")
        else:
            why = json.loads(res.body).get("error")
            why = (why.get("message") or why.get("code")) if isinstance(why, dict) else why
            fallback = "its firmware cannot update over the air" if res.status_code == 404 else f"error {res.status_code}"
            finish(id, d, "refused", str(why or fallback)[:200])
        return res

    @app.get(B + "/tanks/{id}/ota")
    async def progress(id: str): return await proxy(conn_or_404(id), "GET", "/ota")
