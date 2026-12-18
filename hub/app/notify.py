"""ntfy + Discord + webhook delivery (06 §7.3): retries, HMAC signature, per-target rate limit. Target config is stored in plaintext (ponytail: Fernet-encrypt with a secret env key)."""
import asyncio, hashlib, hmac, json, time
import httpx
from .alerts.engine import iso
from .text import compose, title

PRIO = {"critical": "5", "warning": "4", "info": "3"}
COLOR = {"critical": 0xE74C3C, "warning": 0xF1C40F, "info": 0x3498DB}     # Discord embed colours
TAG = {"critical": "rotating_light", "warning": "warning", "info": "information_source"}

class Notifier:
    def __init__(self, store, retry=(1, 2, 4), limit=30, window_s=600):
        self.st, self.retry, self.limit, self.window_s = store, retry, limit, window_s
        self.sent, self.supp = {}, {}

    async def dispatch(self, n):
        want = n["rule"]["notify_targets"]
        if want is None: want = self.st.settings_for(n["tank_id"])["notify_targets"]         # then the tank's own choice; None means everyone
        for t in self.st.targets():
            if t["enabled"] and (want is None or t["id"] in want): await self.send(t, n)

    async def send(self, t, n, now=None):
        now = time.time() if now is None else now
        w = [x for x in self.sent.get(t["id"], []) if now - x < self.window_s]
        if len(w) >= self.limit:
            self.sent[t["id"]] = w; self.supp[t["id"]] = self.supp.get(t["id"], 0) + 1; return False
        self.sent[t["id"]] = w + [now]
        sup = self.supp.pop(t["id"], 0)
        if sup: n = {**n, "message": f"({sup} suppressed) {n['message']}"}
        url, headers, body = self._request(t, n)
        err = None
        for i in range(len(self.retry) + 1):
            try:
                async with httpx.AsyncClient(timeout=5) as c: r = await c.post(url, content=body, headers=headers)
                if r.status_code < 300: return True
                err = f"HTTP {r.status_code}"
            except httpx.HTTPError as e: err = str(e) or type(e).__name__
            if i < len(self.retry): await asyncio.sleep(self.retry[i])
        self.st.add_event(n["tank_id"], 0, None, iso(now), "notify_failed", {"target": t["name"], "error": err}, "hub")
        return False

    def _request(self, t, n):
        c, r, kind = t["config"], n["rule"], n["kind"]
        if t["kind"] == "ntfy":
            h = {"Title": title(n).encode("ascii", "replace").decode(),
                 "Priority": PRIO.get(r["severity"], "3"), "Tags": "white_check_mark" if kind == "resolved" else TAG.get(r["severity"], "warning")}
            if c.get("token"): h["Authorization"] = f"Bearer {c['token']}"
            return f"{c.get('server', 'https://ntfy.sh').rstrip('/')}/{c['topic']}", h, compose(n).encode()
        if t["kind"] == "discord":
            embed = {"title": title(n)[:256], "description": compose(n, bold=lambda s: f"**{s}**")[:2000],
                     "color": 0x2ECC71 if kind == "resolved" else COLOR.get(r["severity"], 0x3498DB), "timestamp": iso(n["ts"])}
            return c["url"], {"Content-Type": "application/json"}, json.dumps({"username": "TankCtl", "embeds": [embed]}).encode()
        body = json.dumps({"tank_id": n["tank_id"], "rule": r["name"], "severity": r["severity"], "state": kind, "message": n["message"], "details": compose(n), "ts": n["ts"]}).encode()
        h = {"Content-Type": "application/json"}
        if c.get("secret"): h["X-TankCtl-Signature"] = hmac.new(c["secret"].encode(), body, hashlib.sha256).hexdigest()
        return c["url"], h, body
