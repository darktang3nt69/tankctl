"""ntfy + Discord + webhook + web push delivery (06 §7.3): retries, HMAC signature, per-target rate limit. Target config is stored in plaintext (ponytail: Fernet-encrypt with a secret env key)."""
import asyncio, hashlib, hmac, json, logging, time
import httpx
from . import webpush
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
        jobs = [(self.st.outbox_add(t["id"], n), t) for t in self.st.targets() if t["enabled"] and (want is None or t["id"] in want)]
        for row, t in jobs:
            await self.send(t, n); self.st.outbox_del(row)        # a restart skips the delete, and resend() picks it up

    async def resend(self):
        """Messages a restart cut off. Older than an hour is stale news and is dropped."""
        for row in self.st.outbox():
            t = self.st.target(row["target_id"])
            try:
                if t and t["enabled"] and time.time() - row["notice"]["ts"] < 3600: await self.send(t, row["notice"])
            except Exception: logging.getLogger("hub").exception("resend failed")
            self.st.outbox_del(row["id"])

    async def send(self, t, n, now=None):
        now = time.time() if now is None else now
        k = (t["id"], n["rule"]["severity"] == "critical")       # critical alerts have their own budget: chatter cannot use it up
        w = [x for x in self.sent.get(k, []) if now - x < self.window_s]
        if len(w) >= self.limit:
            self.sent[k] = w; self.supp[k] = self.supp.get(k, 0) + 1; return False
        self.sent[k] = w + [now]
        sup = self.supp.pop(k, 0)
        if sup: n = {**n, "message": f"({sup} suppressed) {n['message']}"}
        url, headers, body = self._request(t, n)
        err = None
        for i in range(len(self.retry) + 1):
            try:
                async with httpx.AsyncClient(timeout=5) as c: r = await c.post(url, content=body, headers=headers)
                if r.status_code < 300: return True
                if t["kind"] == "webpush" and r.status_code in (404, 410): self.st.del_target(t["id"]); return False   # the browser dropped this subscription
                err = f"HTTP {r.status_code}"
            except httpx.HTTPError as e: err = str(e) or type(e).__name__
            if i < len(self.retry): await asyncio.sleep(self.retry[i])
        self.st.add_event(n["tank_id"], 0, None, iso(now), "notify_failed", {"target": t["name"], "error": err}, "hub")
        return False

    def _request(self, t, n):
        c, r, kind = t["config"], n["rule"], n["kind"]
        if t["kind"] == "webpush":
            data = {"title": title(n)[:200], "body": compose(n)[:1000], "kind": kind, "rule_id": r.get("id"), "tank_id": n["tank_id"], "subject": n.get("subject", "")}
            h = {"Authorization": webpush.authorization(c["endpoint"], self.st.vapid_key()), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
                 "TTL": "86400", "Urgency": "high" if r["severity"] == "critical" else "normal"}
            return c["endpoint"], h, webpush.encrypt(json.dumps(data).encode(), c["keys"]["p256dh"], c["keys"]["auth"])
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
