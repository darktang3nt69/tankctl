"""One TankConnection per tank (06 §2-§4): handshake -> sync (reconcile config, backfill history, catch up events) -> WS stream."""
import asyncio, hashlib, hmac, json, logging, random, re, secrets, time
from datetime import datetime
import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException
from .config import canonical_hash, schema_errors

def stamp_override(relay, now):
    """The device reports seconds remaining at send time; keep a deadline so it stays true when read later."""
    o = relay.get("override")
    if o and o.get("remaining_s") is not None: o["until"] = now + o["remaining_s"]
    return relay

# What a board sends is untrusted: it is cut down to this shape here, once, before rules, storage and the browser see it.
NAME = re.compile(r"[a-z][a-z0-9_]{0,15}")      # relay and sensor names (contract/config.schema.json); they end up in URL paths
def named(v): return {k: x for k, x in list(v.items())[:16] if NAME.fullmatch(k) and isinstance(x, dict)} if isinstance(v, dict) else {}
def number(v): return v if type(v) in (int, float) else None

def clean_relay(v):
    if not isinstance(v.get("reason", ""), str): v["reason"] = ""

def clean_state(s):
    if not isinstance(s, dict): raise ValueError("state is not an object")
    s = {**s, **{k: s[k] if isinstance(s.get(k), dict) else {} for k in ("config", "time", "net")}, "relays": named(s.get("relays")), "sensors": named(s.get("sensors"))}
    if type(s["config"].get("rev", 0)) is not int: s["config"]["rev"] = 0
    if not isinstance(s["config"].get("hash", ""), (str, type(None))): s["config"]["hash"] = None
    if not isinstance(s["time"].get("local", ""), str): del s["time"]["local"]
    for v in s["relays"].values(): clean_relay(v)
    for v in s["sensors"].values():
        if "value" in v: v["value"] = number(v["value"])
    if "rssi" in s["net"]: s["net"]["rssi"] = number(s["net"]["rssi"])
    if "fw" in s and not isinstance(s["fw"], str): del s["fw"]
    return s

def clean_event(e):
    """The event if it is usable, else None."""
    if not (isinstance(e, dict) and isinstance(e.get("t"), str) and type(e.get("seq")) is int and isinstance(e.get("type"), str) and re.fullmatch(r"[a-z_]{1,40}", e["type"])): return None
    if e["type"] == "note" or e["type"].startswith("care_") or len(e["t"]) > 32: return None        # written by people and by the hub only
    d = e["data"] if isinstance(e.get("data"), dict) else {}
    d = {k: v for k, v in list(d.items())[:12] if len(k) <= 32 and (type(v) in (int, float, bool) or isinstance(v, str) and len(v) <= 64)}
    if e["type"] == "relay_changed" and not (isinstance(d.get("relay"), str) and NAME.fullmatch(d["relay"]) and "on" in d): return None
    return {**e, "data": d}

TLS = httpx.create_ssl_context()      # one list of trusted authorities for all tanks: each client would load its own copy, 0.6 MB a tank

class Fault(Exception): pass          # identity_mismatch / auth_failed: retry with backoff, never push config

def epoch(iso): return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()

class Conn:
    def __init__(self, hub, tank):
        self.hub, self.id, self.tank = hub, tank["id"], tank
        self.client = httpx.AsyncClient(base_url=tank["address"] + "/api/v1", timeout=httpx.Timeout(5, connect=3), verify=TLS)
        self.lock = asyncio.Lock()                        # serialises config pushes / overrides / reconcile for this tank
        self.state, self.drift, self.fault, self.streaming = None, None, None, False
        self.last_seen, self.lost_at, self.task, self.pub_status = None, time.time(), None, None
        self.pub_drift = None
        self.why_pending = None                            # why the last settings push is still waiting
        self.trusted = False                               # this session: the board has shown it holds the token (or is too old to)
        self.minute = []                                   # this minute's readings, not stored yet
        self.catch_up = False                              # first sync after a hub start: tell what happened meanwhile

    # -- status ---------------------------------------------------------------------------------------------------
    def degraded(self):
        s = self.state or {}
        return (not s.get("time", {}).get("trusted", True) or (s.get("config", {}).get("rev", 0) > 0 and not s["config"].get("valid", True))
                or any(r.get("latched") for r in s.get("relays", {}).values()))
    @property
    def status(self):
        if self.fault: return self.fault
        if self.streaming: return "degraded" if self.degraded() else "online"
        return "offline" if time.time() - self.lost_at >= self.hub.offline_after_s else "connecting"
    @property
    def dev_rev(self): return (self.state or {}).get("config", {}).get("rev", 0)

    # -- lifecycle ------------------------------------------------------------------------------------------------
    def start(self): self.task = asyncio.create_task(self.run())
    async def stop(self):
        if self.task: self.task.cancel()
        await asyncio.gather(*[t for t in [self.task] if t], return_exceptions=True)
        self.store_minute()
        await self.client.aclose()

    async def run(self):
        i = 0
        while True:
            try:
                await self.session(); i = 0
            except asyncio.CancelledError: raise
            except Fault as f: self.fault = str(f)
            except (httpx.HTTPError, OSError, WebSocketException, asyncio.TimeoutError, ValueError, KeyError): pass
            except Exception: logging.getLogger("hub").exception("tank %s: connection failed", self.id)    # never let the task die: the tank would stay "online"
            if self.streaming: self.lost_at = time.time()
            self.streaming = self.trusted = False
            b = self.hub.backoff[min(i, len(self.hub.backoff) - 1)]; i += 1
            await asyncio.sleep(b * random.uniform(0.8, 1.2))

    async def call(self, method, path, headers=None, **kw):
        if not self.trusted and (self.fault == "identity_mismatch" or self.hub.store.proven(self.id)): raise httpx.ConnectError("not verified")    # never hand the token to an unchecked host
        return await self.fetch(method, path, headers={"Authorization": f"Bearer {self.tank['token']}", **(headers or {})}, **kw)

    async def fetch(self, method, path, limit=1 << 20, **kw):
        """A reply from the tank's address, cut off at `limit` bytes and 30 s: whatever answers there must not fill the hub's memory."""
        async def read():
            async with self.client.stream(method, path, **kw) as r:
                body = b""
                async for chunk in r.aiter_bytes():
                    body += chunk
                    if len(body) > limit: raise httpx.ReadError("the reply is too big")
                return httpx.Response(r.status_code, content=body)
        return await asyncio.wait_for(read(), 30)

    async def session(self):
        nonce = secrets.token_hex(16)
        info = (await self.fetch("GET", "/info", params={"nonce": nonce})).json()
        if info["id"] != self.id: raise Fault("identity_mismatch")
        # Proof before token. Firmware without it is taken on its word until it has proved itself once.
        st, proof = self.hub.store, info.get("proof")
        if proof is not None:
            want = hmac.new(self.tank["token"].encode(), f"tankctl-proof:{nonce}".encode(), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(str(proof).encode(), want.encode()): raise Fault("auth_failed")
            st.set_proven(self.id)
        elif st.proven(self.id): raise Fault("identity_mismatch")
        self.trusted = True
        r = await self.call("GET", "/state")
        if r.status_code == 401: raise Fault("auth_failed")
        self.fault = None; self.state = clean_state(r.json()); self.last_seen = self.state["uptime_at"] = time.time()
        self.hub.store.add_event(self.id, 0, None, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "device_online", {"boot_id": self.state["boot_id"]}, "hub")
        async with self.lock: await self.sync()
        self.hub.evaluate(self)
        async with connect(self.tank["address"].replace("http", "ws", 1) + "/ws", compression=None) as ws:        # the boards can't compress; offering it reserves memory for every tank
            await ws.send(json.dumps({"op": "auth", "token": self.tank["token"]}))
            self.streaming = True
            while True:                                    # 45 s without any frame = dead (06 §2)
                msg = json.loads(await asyncio.wait_for(ws.recv(), self.hub.dead_after_s))
                self.last_seen = time.time(); await self.on_frame(msg)

    # -- sync (06 §3) ---------------------------------------------------------------------------------------------
    async def sync(self):
        await self.reconcile()
        soon = time.time() + 86400                           # a board clock far ahead must not stop the backfill for good
        last = self.hub.store.q("SELECT MAX(ts) m FROM samples WHERE tank_id=? AND ts<?", (self.id, soon))[0]["m"] or 0
        since = max(0, int(last) - 120)
        for _ in range(10):                                  # the device sends at most 500, oldest first; it holds 1440
            page = (await self.call("GET", "/history", params={"since": since})).json().get("samples", [])
            for s in page:
                ts = epoch(s["t"])
                if last - 120 <= ts < soon: self.hub.store.add_sample_if_minute_empty(self.id, ts, number(s.get("water_temp")), number(s.get("tds")), number(s.get("flags")) or 0)
            if len(page) < 500: break
            since = int(epoch(page[-1]["t"])) + 1
        known = self.hub.store.last_device_event(self.id) or {"boot_id": 0, "seq": 0}
        ev = (await self.call("GET", "/events", params={"boot_id": known["boot_id"], "since_seq": known["seq"]})).json()
        events = [e for e in map(clean_event, ev["events"]) if e]
        for e in events: self.hub.store.add_event(self.id, ev["boot_id"], e["seq"], e["t"], e["type"], e["data"], "device")
        if any(e["type"] == "rtc_drift_large" for e in events): await self.set_clock()
        if known["boot_id"]: self.away(events)         # a tank never heard before has only history
        self.catch_up = False

    def away(self, events):
        """One message, not a replay, for switching and feeding while the hub was down (last 24 h only)."""
        if not self.catch_up: return
        self.catch_up = False
        count = {}
        for e in events:
            if e["type"] not in ("relay_changed", "fed") or time.time() - epoch(e["t"]) > 86400: continue
            what = f"the {e['data']['relay']} switched" if e["type"] == "relay_changed" else "the feeder fed"
            count[what] = count.get(what, 0) + 1
        if not count: return
        times = lambda n: "once" if n == 1 else f"{n} times"
        n = {"kind": "firing", "tank_id": self.id, "tank_name": self.tank["name"] or self.id, "ts": int(time.time()),
             "message": "While the hub was away: " + ", ".join(f"{w} {times(c)}" for w, c in count.items()) + ".",
             "rule": {"id": 0, "name": "While the hub was away", "type": "relay", "severity": "info", "notify_targets": None}}
        task = asyncio.create_task(self.hub.notifier.dispatch(n)); self.hub.tasks.add(task); task.add_done_callback(self.hub.tasks.discard)

    # -- config reconcile (06 §6.2) --------------------------------------------------------------------------------
    async def reconcile(self):
        st, dev = self.hub.store, (self.state or {}).get("config", {})
        intent = st.intent(self.id)
        if intent is None:
            if dev.get("rev", 0) > 0: await self.candidate()         # device has config we never saw: ask a human
            return
        if dev.get("hash") == intent["hash"]:
            if intent["state"] != "applied": st.set_rev_state(self.id, intent["rev"], "applied")
            self.drift = None
        elif dev.get("rev", 0) > intent["rev"]: await self.candidate()                   # never overwrite silently
        elif dev.get("rev", 0) == intent["rev"] and dev.get("hash"):                     # impossible unless tampering/bug
            st.add_event(self.id, 0, None, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "config_hash_mismatch", {"rev": dev["rev"]}, "hub")
            await self.push_new(intent["doc"], "hub", "hash mismatch repair")
        else: await self.push(intent["rev"])

    async def candidate(self):
        r = (await self.call("GET", "/config")).json()
        if type(r["rev"]) is not int or schema_errors({k: v for k, v in r["config"].items() if k != "rev"}): return    # never keep a config that does not fit the contract
        # ponytail: INSERT OR IGNORE: a hub rev with the same number but different content keeps its row; revs are max(hub, device)+1 so collisions need out-of-band edits
        self.hub.store.add_rev(self.id, r["rev"], {k: v for k, v in r["config"].items() if k != "rev"}, r["hash"], "device", "device ahead", "candidate")
        self.drift = "device_ahead"

    async def push(self, rev):                       # caller holds self.lock; returns applied|pending|rejected
        st, row = self.hub.store, self.hub.store.rev(self.id, rev)
        try: r = await self.call("PUT", "/config", json={**row["doc"], "rev": rev})
        except (httpx.HTTPError, OSError):
            self.why_pending = "The tank did not answer. Your settings are kept and will be sent when it does."; return "pending"
        self.why_pending = None
        if r.status_code == 200:
            st.set_rev_state(self.id, rev, "applied"); self.drift = None; self.hub.bus.publish(self.id, "config_applied", {"rev": rev, "hash": row["hash"]})
            if self.state: self.state["config"] = {"rev": rev, "hash": row["hash"], "valid": True}
            return "applied"
        try: err = dict(r.json().get("error", {}))
        except (ValueError, TypeError, AttributeError): err = {}
        if r.status_code == 422:
            st.set_rev_state(self.id, rev, "rejected", err.get("details", {}).get("errors"))
            self.hub.bus.publish(self.id, "config_rejected", {"rev": rev, "errors": err.get("details", {}).get("errors")})
            st.set_intent(self.id, st.latest_rev_in_state(self.id, "applied")); return "rejected"
        self.why_pending = ("The tank saves new settings at most 12 times an hour, to protect its memory. Yours are kept and sent automatically when it allows."
                            if r.status_code == 429 else f"The tank did not take the settings yet ({err.get('message', r.status_code)}). They are kept and will be sent again.")
        return "pending"                             # stale_rev etc.: the retry or the next reconcile sorts it out

    async def push_new(self, doc, author, note):     # new rev = max(hub, device) + 1
        rev = max(self.hub.store.max_rev(self.id), self.dev_rev) + 1
        self.hub.store.add_rev(self.id, rev, doc, canonical_hash(doc), author, note); self.hub.store.set_intent(self.id, rev)
        self.hub.bus.publish(self.id, "config_pending", {"rev": rev})
        return rev, await self.push(rev)

    async def set_clock(self):
        """The board will not let internet time move its clock by more than 10 minutes; the hub, which it trusts, may."""
        try: await self.call("POST", "/time", json={"utc": int(time.time())})
        except (httpx.HTTPError, OSError): pass

    async def refresh_state(self):
        try: r = await self.call("GET", "/state")
        except (httpx.HTTPError, OSError): return                    # the next hello brings it
        if r.status_code != 200: return
        s = clean_state(r.json())
        before = self.state
        for v in s.get("relays", {}).values(): stamp_override(v, time.time())
        self.state = {**s, "uptime_at": time.time()}
        if before is None or before.get("relays") != self.state.get("relays"): self.hub.bus.publish(self.id, "state", self.state)

    def announce(self, type, data):
        """Everyday activity to the notify targets: light and pump switching, feedings."""
        if type == "relay_changed":
            relay, state = data["relay"], "on" if data["on"] else "off"
            why = {"schedule": ", on its timer", "override": ", switched by hand", "default": ", back to its normal setting", "fail_safe": ", its safe setting"}
            name, message = f"{relay.capitalize()} {state}", f"The {relay} turned {state}{why.get(data.get('reason'), '')}."
        elif type == "fed":
            p = data.get("portions", 1)
            if not isinstance(p, int) or not 0 < p <= 10: p = 1
            name, message = "Fed", f"The feeder dropped food ({p} portion{'' if p == 1 else 's'})."
        else: return
        n = {"kind": "firing", "tank_id": self.id, "tank_name": self.tank["name"] or self.id, "message": message, "ts": int(time.time()),
             "rule": {"id": 0, "name": name, "type": "relay", "severity": "info", "notify_targets": None}}
        task = asyncio.create_task(self.hub.notifier.dispatch(n)); self.hub.tasks.add(task); task.add_done_callback(self.hub.tasks.discard)

    def keep(self, *reading):
        """Readings come every 10 s; one a minute is stored, the mean of the good ones, like the board's own history."""
        if self.minute and self.minute[0][0] // 60 != reading[0] // 60: self.store_minute()
        self.minute.append(reading)

    def store_minute(self):
        if not self.minute: return
        ts, temp, tds, flags = zip(*self.minute); self.minute = []
        mean = lambda vs: round(sum(good) / len(good), 3) if (good := [v for v in vs if v is not None]) else None
        self.hub.store.add_sample(self.id, ts[0] // 60 * 60, mean(temp), mean(tds), min(flags))

    # -- ingest (06 §4) -------------------------------------------------------------------------------------------
    async def on_frame(self, m):
        t, d, st = m["type"], m.get("data", {}), self.hub.store
        if t == "relay":
            if not NAME.fullmatch(str(d["name"])): return
            clean_relay(d); stamp_override(d, time.time())
        if t == "config" and type(d.get("rev")) is not int: return
        if t == "event":
            d = clean_event(d)
            if not d: return
        if t == "sample":
            d = {k: v for k, v in d.items() if k not in ("water_temp", "tds", "rssi") or (isinstance(v, dict) if k != "rssi" else number(v) is not None)}
            for k in ("water_temp", "tds"):
                if k in d: d[k] = {"v": number(d[k].get("v")), "valid": bool(d[k].get("valid"))}
        if t == "hello":
            d = {**d, "state": clean_state(d["state"])}
            for r in d["state"].get("relays", {}).values(): stamp_override(r, time.time())
        if t in ("relay", "sample"): self.hub.bus.publish(self.id, t, d)
        if t == "hello": self.state = {**d["state"], "uptime_at": time.time()}          # so a page can keep counting from here
        elif t == "relay" and self.state: self.state.setdefault("relays", {})[d["name"]] = {k: v for k, v in d.items() if k != "name"}
        elif t == "event":
            st.add_event(self.id, m["boot_id"], d["seq"], d["t"], d["type"], d["data"], "device")
            if d["type"] == "rtc_drift_large": await self.set_clock()
            self.announce(d["type"], d["data"])     # live events only: history fetched after an outage is not replayed to the phone
            await self.refresh_state()      # deltas only carry on/off changes: not the clock, a new countdown or a new auto-off
            self.hub.bus.publish(self.id, t, d)
        elif t == "sample":
            got = {k: d[k] for k in ("water_temp", "tds") if d.get(k)}             # a sensor that is not fitted is simply not there
            if got:
                s = lambda k: got[k]["v"] if k in got and got[k]["valid"] else None
                if epoch(m["ts"]) < time.time() + 86400: self.keep(epoch(m["ts"]), s("water_temp"), s("tds"), 0 if got.get("water_temp", {}).get("valid", True) else 3)
            if self.state:
                for k, v in got.items(): self.state.setdefault("sensors", {}).setdefault(k, {}).update(value=v["v"], valid=v["valid"])
                if "rssi" in d: self.state.setdefault("net", {})["rssi"] = d["rssi"]
        elif t == "config" and self.state:
            self.state["config"] = {**self.state.get("config", {}), "rev": d["rev"], "hash": d["hash"]}
            async with self.lock: await self.reconcile()
            await self.refresh_state()
        self.hub.evaluate(self)
