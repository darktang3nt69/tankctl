"""A tank's photo, and the last seven days in three numbers."""
import calendar, json, time
from fastapi import Request
from fastapi.responses import Response

PHOTO_MAX = 600_000                                             # the page shrinks pictures well below this before sending
WEEK = 7 * 86400

def week(store, tank, now):
    start = now - WEEK
    offline = {r["name"] for r in store.q("SELECT name FROM alert_rules WHERE type='device_offline'")}
    # ponytail: reads every matching event of the tank; add a time bound once the log is large enough to notice
    rows = store.q("SELECT type, data, t FROM events WHERE tank_id=? AND type IN ('fed','relay_changed','alert_fired','alert_resolved') ORDER BY t, id", (tank,))
    fed, since, total, down, down_s = 0, {}, {}, None, 0
    for r in rows:
        d, at = json.loads(r["data"]), calendar.timegm(time.strptime(r["t"][:19], "%Y-%m-%dT%H:%M:%S"))
        if r["type"] == "fed": fed += at >= start
        elif r["type"] == "relay_changed":
            name = d["relay"]
            if d["on"]: since.setdefault(name, at)
            elif name in since: total[name] = total.get(name, 0) + max(0, at - max(since.pop(name), start))
        elif d.get("rule") in offline:
            if r["type"] == "alert_fired": down = at if down is None else down
            elif down is not None: down_s += max(0, at - max(down, start)); down = None
    for name, on in since.items(): total[name] = total.get(name, 0) + max(0, now - max(on, start))
    if down is not None: down_s += max(0, now - max(down, start))
    return {"fed": fed, "on_s": {k: int(v) for k, v in total.items()}, "offline_s": int(down_s)}

def register(app, hub, B, conn_or_404, err):
    @app.get(B + "/tanks/{id}/week")
    def get_week(id: str): conn_or_404(id); return week(hub.store, id, time.time())

    @app.get(B + "/tanks/{id}/photo")
    def get_photo(id: str):
        data = hub.store.photo(id)
        if not data: return err(404, "no_photo", "no photo for this tank")
        return Response(data, media_type="image/jpeg", headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000"})     # the page asks for ?v=<when it changed>

    @app.put(B + "/tanks/{id}/photo")
    async def put_photo(id: str, request: Request):
        conn_or_404(id); data = bytearray()
        async for chunk in request.stream():
            data += chunk
            if len(data) > PHOTO_MAX: return err(413, "too_large", "the picture is too large")
        if not data.startswith(b"\xff\xd8\xff"): return err(422, "validation_failed", "the picture must be a JPEG")
        hub.store.set_photo(id, bytes(data)); return {"ok": True}

    @app.delete(B + "/tanks/{id}/photo")
    def del_photo(id: str): conn_or_404(id); hub.store.set_photo(id, None); return {"ok": True}
