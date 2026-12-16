"""Firmware images and over-the-air updates, one tank at a time (04 §12, 06 §8).

The device is what enforces the signature: it verifies it against the key compiled into it before booting an image.
ponytail: the hub only checks the signature's shape (no release key exists yet); verify here too once it does.
ponytail: no canary or waves; add them when there is more than a tank or two."""
import base64, binascii, hashlib, re, secrets, time
from fastapi import Request
from fastapi.responses import FileResponse

CAP = 4 * 2**20                                               # an ESP32 app partition is under 2 MB
VERSION = re.compile(r"\d+\.\d+\.\d+(?:[-+][\w.]{1,16})?")

def number(v): return tuple(map(int, re.match(r"(\d+)\.(\d+)\.(\d+)", v).groups()))       # 3.0.10 is after 3.0.2

def older(target, current):
    """True if installing `target` over `current` goes backwards (or sideways), which the device refuses unless forced."""
    return bool(current and VERSION.fullmatch(current)) and target != current and number(target) <= number(current)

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

    @app.post(B + "/tanks/{id}/ota")
    async def start(id: str, request: Request):
        version = str((await request.json()).get("version", "")); c = conn_or_404(id); f = st.firmware(version)
        if not f: return err(404, "unknown_firmware", "no such version")
        f = f[0]; base = (public_url or str(request.base_url)).rstrip("/")
        back = older(version, (c.state or {}).get("fw"))
        res = await proxy(c, "POST", "/ota", headers={"X-Force": "1"} if back else None, json={"version": version, "url": f"{base}/fw/{version}/{f['token']}/tankctl-esp32.bin", "size": f["size"], "sha256": f["sha256"], "sig": f["sig"]})
        if res.status_code < 300: st.add_event(id, 0, None, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "ota_started", {"version": version, "rollback": back}, "user")
        return res

    @app.get(B + "/tanks/{id}/ota")
    async def progress(id: str): return await proxy(conn_or_404(id), "GET", "/ota")
