import pathlib
import json, sqlite3, threading, time

SCHEMA = """
CREATE TABLE IF NOT EXISTS tanks(id TEXT PRIMARY KEY, name TEXT, address TEXT, token TEXT, created REAL);
CREATE TABLE IF NOT EXISTS config_revs(tank_id TEXT, rev INTEGER, doc TEXT, hash TEXT, author TEXT, note TEXT,
  state TEXT, errors TEXT, created REAL, PRIMARY KEY(tank_id, rev));
CREATE TABLE IF NOT EXISTS tank_intent(tank_id TEXT PRIMARY KEY, rev INTEGER);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, tank_id TEXT, boot_id INTEGER, seq INTEGER, t TEXT,
  type TEXT, data TEXT, source TEXT, UNIQUE(tank_id, boot_id, seq));
CREATE TABLE IF NOT EXISTS alert_rules(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, type TEXT, tank_id TEXT, params TEXT, severity TEXT,
  cooldown_s INTEGER, enabled INTEGER DEFAULT 1, notify_targets TEXT);
CREATE TABLE IF NOT EXISTS alert_state(rule_id INTEGER, tank_id TEXT, subject TEXT, state TEXT, since REAL, last_notified REAL, false_since REAL,
  acked INTEGER DEFAULT 0, detail TEXT, PRIMARY KEY(rule_id, tank_id, subject));
CREATE TABLE IF NOT EXISTS notify_targets(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, kind TEXT, config TEXT, enabled INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY, pw TEXT);
CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY, user TEXT, csrf TEXT, expires REAL);
CREATE TABLE IF NOT EXISTS api_tokens(name TEXT PRIMARY KEY, sid TEXT, created REAL);
CREATE TABLE IF NOT EXISTS firmware(version TEXT PRIMARY KEY, size INTEGER, sha256 TEXT, sig TEXT, token TEXT, created REAL);
CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY, address TEXT, token TEXT, mac TEXT, fw TEXT, state TEXT, created REAL, seen REAL);
CREATE TABLE IF NOT EXISTS tank_proof(tank_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS setup_skipped(user TEXT PRIMARY KEY);   -- who dismissed the first-run checklist, whichever browser they use
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, target_id INTEGER, notice TEXT);
CREATE TABLE IF NOT EXISTS ota_status(tank_id TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS tank_care(tank_id TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS photos(tank_id TEXT PRIMARY KEY, data BLOB, ts REAL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS vapid(id INTEGER PRIMARY KEY CHECK(id=1), key TEXT);   -- signs web push; not a setting, so no API shows it
CREATE TABLE IF NOT EXISTS tank_settings(tank_id TEXT, key TEXT, value TEXT, PRIMARY KEY(tank_id, key));
CREATE TABLE IF NOT EXISTS samples(tank_id TEXT, ts INTEGER, water_temp REAL, tds REAL, flags INTEGER, PRIMARY KEY(tank_id, ts));
"""

class Store:
    # ponytail: sync sqlite3 behind one lock, called from the event loop (statements are sub-ms); move to a writer queue if that stops being true.
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False); self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        if path != ":memory:": self.db.execute("PRAGMA journal_mode=WAL")
        self.migrate()

    def migrate(self):
        self.db.executescript(SCHEMA)
        # rows an older hub stored as 1970: take the date of the next event this tank recorded once it had a clock
        self.q("UPDATE events SET t = COALESCE((SELECT e.t FROM events e WHERE e.tank_id=events.tank_id AND e.id>events.id AND e.t>='2025' ORDER BY e.id LIMIT 1), t) WHERE source='device' AND t<'2025'")
        if "notes" not in {r[1] for r in self.db.execute("PRAGMA table_info(firmware)")}:      # table first shipped without it
            self.db.execute("ALTER TABLE firmware ADD COLUMN notes TEXT DEFAULT ''")

    def q(self, sql, args=()):
        with self.lock:
            rows = self.db.execute(sql, args).fetchall(); self.db.commit(); return [dict(r) for r in rows]

    def snapshot(self, out):
        """Online copy of the whole database to `out` (a crash mid-copy must not look like a finished file)."""
        out = pathlib.Path(out); tmp = out.with_name(out.name + ".partial"); tmp.unlink(missing_ok=True)
        dst = sqlite3.connect(tmp)
        try:
            with self.lock: self.db.backup(dst)
        finally: dst.close()
        tmp.replace(out)

    REQUIRED = {"tanks", "config_revs", "alert_rules", "notify_targets", "users", "samples", "events"}
    def check(self, path):
        """Raises ValueError (with a sentence for the user) unless `path` is a usable hub backup."""
        try:
            src = sqlite3.connect(f"file:{pathlib.Path(path).as_posix()}?mode=ro", uri=True)
            try:
                if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok": raise ValueError("The file is damaged.")
                if not self.REQUIRED <= {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}: raise ValueError("This is not a TankCtl backup.")
                if not src.execute("SELECT 1 FROM users LIMIT 1").fetchone(): raise ValueError("This backup has no user, so nobody could sign in.")
                if src.execute("PRAGMA page_size").fetchone()[0] != self.db.execute("PRAGMA page_size").fetchone()[0]: raise ValueError("This backup was made with different database settings and cannot be restored here.")
            finally: src.close()
        except sqlite3.DatabaseError as e: raise ValueError("This is not a TankCtl backup.") from e

    def restore(self, path):
        """Replace everything with the contents of a backup file; a refused file changes nothing."""
        self.check(path)
        src = sqlite3.connect(f"file:{pathlib.Path(path).as_posix()}?mode=ro", uri=True)
        try:
            with self.lock:
                toks = self.db.execute("SELECT * FROM api_tokens").fetchall()                # access tokens belong to this hub: a restore must not revive revoked ones
                src.backup(self.db); self.migrate()                           # one transaction in the backup call; SCHEMA adds tables an older backup lacks
                self.db.execute("DELETE FROM sessions"); self.db.execute("DELETE FROM api_tokens"); self.db.executemany("INSERT INTO api_tokens VALUES(?,?,?)", [tuple(t) for t in toks]); self.db.commit()
        finally: src.close()

    def backup(self, dir, day, keep=14):
        """Online copy to dir/hub-<day>.db, once per day; prunes to the newest `keep`. Returns the path, or None if already done."""
        dir = pathlib.Path(dir); dir.mkdir(parents=True, exist_ok=True)
        out = dir / f"hub-{day}.db"
        if out.exists(): return None
        self.snapshot(out)
        for old in sorted(dir.glob("hub-*.db"))[:-keep]: old.unlink()
        return out

    # tanks
    def add_tank(self, id, name, address, token): self.q("INSERT INTO tanks VALUES(?,?,?,?,?)", (id, name, address.rstrip("/"), token, time.time()))
    def proven(self, id): return bool(self.q("SELECT 1 FROM tank_proof WHERE tank_id=?", (id,)))
    def all_proven(self): return {r["tank_id"] for r in self.q("SELECT tank_id FROM tank_proof")}
    def set_proven(self, id): self.q("INSERT OR IGNORE INTO tank_proof VALUES(?)", (id,))
    def forget_proof(self, id): self.q("DELETE FROM tank_proof WHERE tank_id=?", (id,))
    def update_tank(self, id, name=None, address=None, token=None):
        if token is not None: self.forget_proof(id)          # new token or reset board: trust it afresh
        self.q("UPDATE tanks SET name=COALESCE(?,name), address=COALESCE(?,address), token=COALESCE(?,token) WHERE id=?", (name, address and address.rstrip("/"), token, id))
    def del_note(self, id, event_id): self.q("DELETE FROM events WHERE tank_id=? AND id=? AND type='note'", (id, event_id))    # only notes: the log itself is not editable
    def tanks(self): return self.q("SELECT * FROM tanks ORDER BY id")
    def tank(self, id): return (self.q("SELECT * FROM tanks WHERE id=?", (id,)) or [None])[0]
    def firmware(self, version=None): return self.q("SELECT * FROM firmware WHERE ?1 IS NULL OR version=?1 ORDER BY created DESC", (version,))
    def add_firmware(self, *row): self.q("INSERT INTO firmware(version,size,sha256,sig,token,created,notes) VALUES(?,?,?,?,?,?,?)", row)
    def ota_history(self, limit=100):
        rows = self.q("SELECT e.id, e.tank_id, COALESCE(t.name, e.tank_id) tank, e.t, e.type, e.data FROM events e LEFT JOIN tanks t ON t.id=e.tank_id WHERE e.type LIKE 'ota\\_%' ESCAPE '\\' ORDER BY e.id DESC LIMIT ?", (limit,))
        return [{**r, "data": json.loads(r["data"] or "{}")} for r in rows]
    def del_firmware(self, version): self.q("DELETE FROM firmware WHERE version=?", (version,))

    def pending(self, id=None): return self.q("SELECT * FROM pending WHERE ?1 IS NULL OR id=?1 ORDER BY created", (id,))
    def put_pending(self, id, address, token, mac, fw, created): self.q("INSERT OR REPLACE INTO pending VALUES(?,?,?,?,?,'pending',?,?)", (id, address, token, mac, fw, created, time.time()))
    def reject_pending(self, id): self.q("UPDATE pending SET state='rejected' WHERE id=?", (id,))
    def del_pending(self, id): self.q("DELETE FROM pending WHERE id=?", (id,))

    def ota_status(self, id):
        r = self.q("SELECT data FROM ota_status WHERE tank_id=?", (id,)); return json.loads(r[0]["data"]) if r else None
    def set_ota_status(self, id, data): self.q("INSERT OR REPLACE INTO ota_status VALUES(?,?)", (id, json.dumps(data)))
    def last_event_id(self, id, type): return self.q("SELECT COALESCE(MAX(id),0) m FROM events WHERE tank_id=? AND type=?", (id, type))[0]["m"]

    def care(self, id):
        r = self.q("SELECT data FROM tank_care WHERE tank_id=?", (id,)); return json.loads(r[0]["data"]) if r else {}
    def set_care(self, id, data): self.q("INSERT OR REPLACE INTO tank_care VALUES(?,?)", (id, json.dumps(data)))

    def photo(self, id):
        r = self.q("SELECT data FROM photos WHERE tank_id=?", (id,)); return r[0]["data"] if r else None
    def photo_ts(self, id):
        r = self.q("SELECT ts FROM photos WHERE tank_id=?", (id,)); return r[0]["ts"] if r else None
    def photo_times(self): return {r["tank_id"]: r["ts"] for r in self.q("SELECT tank_id, ts FROM photos")}
    def set_photo(self, id, data):
        if data is None: self.q("DELETE FROM photos WHERE tank_id=?", (id,))
        else: self.q("INSERT OR REPLACE INTO photos VALUES(?,?,?)", (id, data, time.time()))
    def del_tank(self, id, purge=False):
        self.set_photo(id, None)
        self.q("DELETE FROM tank_care WHERE tank_id=?", (id,)); self.q("DELETE FROM ota_status WHERE tank_id=?", (id,))
        self.forget_proof(id); self.q("DELETE FROM tanks WHERE id=?", (id,)); self.q("DELETE FROM alert_state WHERE tank_id=?", (id,))    # a removed tank must not leave alerts nobody can clear
        self.q("DELETE FROM tank_settings WHERE tank_id=?", (id,)); self.q("DELETE FROM alert_rules WHERE tank_id=?", (id,))    # its own settings and rules go with it
        if purge:
            for t in ("config_revs", "tank_intent", "events", "samples"): self.q(f"DELETE FROM {t} WHERE tank_id=?", (id,))

    # config revisions (append-only history; intent points at one)
    def max_rev(self, id): return self.q("SELECT COALESCE(MAX(rev),0) m FROM config_revs WHERE tank_id=?", (id,))[0]["m"]
    def add_rev(self, id, rev, doc, hash, author, note="", state="pending"):
        self.q("INSERT OR IGNORE INTO config_revs VALUES(?,?,?,?,?,?,?,NULL,?)", (id, rev, json.dumps(doc), hash, author, note, state, time.time()))
    def rev(self, id, rev):
        r = (self.q("SELECT * FROM config_revs WHERE tank_id=? AND rev=?", (id, rev)) or [None])[0]
        if r: r["doc"] = json.loads(r["doc"]); r["errors"] = json.loads(r["errors"]) if r["errors"] else None
        return r
    def revs(self, id): return [{k: v for k, v in r.items() if k != "doc"} for r in self.q("SELECT * FROM config_revs WHERE tank_id=? ORDER BY rev DESC", (id,))]
    def set_rev_state(self, id, rev, state, errors=None):
        self.q("UPDATE config_revs SET state=?, errors=? WHERE tank_id=? AND rev=?", (state, json.dumps(errors) if errors else None, id, rev))
    def latest_rev_in_state(self, id, state):
        r = self.q("SELECT rev FROM config_revs WHERE tank_id=? AND state=? ORDER BY rev DESC LIMIT 1", (id, state)); return r[0]["rev"] if r else None
    def intent(self, id):
        r = self.q("SELECT rev FROM tank_intent WHERE tank_id=?", (id,)); return self.rev(id, r[0]["rev"]) if r else None
    def set_intent(self, id, rev):
        if rev is None: self.q("DELETE FROM tank_intent WHERE tank_id=?", (id,))
        else: self.q("INSERT OR REPLACE INTO tank_intent VALUES(?,?)", (id, rev))

    # events (device: unique on (boot_id, seq); hub: seq NULL)
    def add_event(self, id, boot_id, seq, t, type, data, source):
        if t < "2025": t = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())     # the device had no clock yet: date it on arrival
        self.q("INSERT OR IGNORE INTO events(tank_id,boot_id,seq,t,type,data,source) VALUES(?,?,?,?,?,?,?)", (id, boot_id, seq, t, type, json.dumps(data), source))
    def prune_events(self, keep=20000):
        """Newest `keep` per tank; notes are the user's own and stay. A misbehaving board must not fill the volume."""
        self.q("DELETE FROM events WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY tank_id ORDER BY id DESC) n FROM events WHERE source!='user') WHERE n>?)", (keep,))
    def last_device_event(self, id):
        r = self.q("SELECT boot_id, seq FROM events WHERE tank_id=? AND source='device' ORDER BY id DESC LIMIT 1", (id,)); return r[0] if r else None
    def events(self, id, limit=100, type=None):
        rows = self.q("SELECT * FROM events WHERE tank_id=? AND (? IS NULL OR type=?) ORDER BY id DESC LIMIT ?", (id, type, type, limit))
        for r in rows: r["data"] = json.loads(r["data"])
        return rows

    # samples (1 per ts; backfill never overwrites a minute already covered by live data)
    def add_sample(self, id, ts, temp, tds, flags): self.q("INSERT OR IGNORE INTO samples VALUES(?,?,?,?,?)", (id, int(ts), temp, tds, flags))
    def add_sample_if_minute_empty(self, id, ts, temp, tds, flags):
        m = int(ts) // 60 * 60
        if not self.q("SELECT 1 FROM samples WHERE tank_id=? AND ts>=? AND ts<?", (id, m, m + 60)): self.add_sample(id, ts, temp, tds, flags)
    def samples(self, id, frm=0, to=2**62, limit=2000, step=1):
        # averaged per `step` seconds so a month is a few hundred points; when over the limit the newest are kept
        step = max(1, int(step))
        return self.q("SELECT * FROM (SELECT ts/?*? AS ts, AVG(water_temp) AS water_temp, AVG(tds) AS tds, MAX(flags) AS flags FROM samples"
                      " WHERE tank_id=? AND ts BETWEEN ? AND ? GROUP BY 1 ORDER BY 1 DESC LIMIT ?) ORDER BY ts", (step, step, id, frm, to, limit))

    def prune_samples(self, before_ts, tank_id=None, skip=()):
        """Drop samples older than before_ts: one tank's, or everyone's except the tanks in `skip` (they keep their own retention)."""
        with self.lock:
            if tank_id is not None: n = self.db.execute("DELETE FROM samples WHERE ts<? AND tank_id=?", (int(before_ts), tank_id)).rowcount
            else: n = self.db.execute(f"DELETE FROM samples WHERE ts<? AND tank_id NOT IN ({','.join('?' * len(skip))})", (int(before_ts), *skip)).rowcount
            self.db.commit(); return n
    def stats(self):
        r = self.q("SELECT COUNT(*) n, MIN(ts) oldest FROM samples")[0]; return {"samples": r["n"], "oldest_sample": r["oldest"]}

    # settings
    def get_settings(self):
        from .settings import DEFAULTS
        got = {r["key"]: json.loads(r["value"]) for r in self.q("SELECT * FROM settings")}
        return {k: ({**v, **got[k]} if isinstance(v, dict) and k in got else got.get(k, v)) for k, v in DEFAULTS.items()}
    def set_settings(self, d):
        for k, v in d.items(): self.q("INSERT OR REPLACE INTO settings VALUES(?,?)", (k, json.dumps(v)))

    # per-tank overrides: only what the user changed is stored; everything else follows the global setting
    def tank_overrides(self, id): return {r["key"]: json.loads(r["value"]) for r in self.q("SELECT key, value FROM tank_settings WHERE tank_id=?", (id,))}
    def set_tank_settings(self, id, d):
        for k, v in d.items():
            if v is None: self.q("DELETE FROM tank_settings WHERE tank_id=? AND key=?", (id, k))
            else: self.q("INSERT OR REPLACE INTO tank_settings VALUES(?,?,?)", (id, k, json.dumps(v)))
    def settings_for(self, id): return {**self.get_settings(), "notify_targets": None, "snooze_until": 0, **self.tank_overrides(id)}
    def retention_overrides(self): return {r["tank_id"]: json.loads(r["value"]) for r in self.q("SELECT tank_id, value FROM tank_settings WHERE key='retention_days'")}

    # alert rules / state / notify targets
    def _rule(self, r): r["params"] = json.loads(r["params"]); r["notify_targets"] = json.loads(r["notify_targets"]) if r["notify_targets"] else None; r["enabled"] = bool(r["enabled"]); return r
    def add_rule(self, name, type, tank_id, params, severity="warning", cooldown_s=600, notify_targets=None):
        with self.lock:
            cur = self.db.execute("INSERT INTO alert_rules(name,type,tank_id,params,severity,cooldown_s,notify_targets) VALUES(?,?,?,?,?,?,?)",
                                  (name, type, tank_id, json.dumps(params), severity, cooldown_s, json.dumps(notify_targets) if notify_targets is not None else None))
            self.db.commit(); return cur.lastrowid
    def rules(self): return [self._rule(r) for r in self.q("SELECT * FROM alert_rules ORDER BY id")]
    def rule_by_id(self, id): r = self.q("SELECT * FROM alert_rules WHERE id=?", (id,)); return self._rule(r[0]) if r else None
    def update_rule(self, id, **kw):
        for k, v in kw.items():
            if k in ("params", "notify_targets"): v = json.dumps(v) if v is not None else None
            if k == "enabled": v = int(v)
            self.q(f"UPDATE alert_rules SET {k}=? WHERE id=?", (v, id))
    def del_rule(self, id): self.q("DELETE FROM alert_rules WHERE id=?", (id,)); self.q("DELETE FROM alert_state WHERE rule_id=?", (id,))
    def alert_rows(self, rule_id, tank_id): return self.q("SELECT * FROM alert_state WHERE rule_id=? AND tank_id=?", (rule_id, tank_id))
    def set_alert(self, r):
        self.q("INSERT OR REPLACE INTO alert_state VALUES(?,?,?,?,?,?,?,?,?)", (r["rule_id"], r["tank_id"], r["subject"], r["state"], r["since"], r["last_notified"], r["false_since"], r["acked"], r["detail"]))
    def del_alert(self, rule_id, tank_id, subject): self.q("DELETE FROM alert_state WHERE rule_id=? AND tank_id=? AND subject=?", (rule_id, tank_id, subject))
    def ack_alert(self, rule_id, tank_id, subject):
        with self.lock:
            n = self.db.execute("UPDATE alert_state SET acked=1 WHERE rule_id=? AND tank_id=? AND subject=? AND state='firing'", (rule_id, tank_id, subject)).rowcount; self.db.commit(); return n > 0
    def active_alerts(self, tank_id=None):
        return self.q("SELECT s.*, r.name rule, r.type, r.severity FROM alert_state s JOIN alert_rules r ON r.id=s.rule_id WHERE s.state IN ('firing','pending') AND (?1 IS NULL OR s.tank_id=?1) ORDER BY s.since", (tank_id,))
    def _target(self, t): t["config"] = json.loads(t["config"]); t["enabled"] = bool(t["enabled"]); return t
    def add_target(self, name, kind, config):
        with self.lock:
            cur = self.db.execute("INSERT INTO notify_targets(name,kind,config) VALUES(?,?,?)", (name, kind, json.dumps(config))); self.db.commit(); return cur.lastrowid
    def vapid_key(self):
        from .webpush import new_key
        self.q("INSERT OR IGNORE INTO vapid VALUES(1,?)", (new_key(),))
        return self.q("SELECT key FROM vapid")[0]["key"]
    def outbox_add(self, target_id, notice):
        with self.lock:
            id = self.db.execute("INSERT INTO outbox(target_id, notice) VALUES(?,?)", (target_id, json.dumps(notice))).lastrowid; self.db.commit(); return id
    def outbox(self): return [{**r, "notice": json.loads(r["notice"])} for r in self.q("SELECT * FROM outbox ORDER BY id")]
    def outbox_del(self, id): self.q("DELETE FROM outbox WHERE id=?", (id,))
    def targets(self): return [self._target(t) for t in self.q("SELECT * FROM notify_targets ORDER BY id")]
    def target(self, id): t = self.q("SELECT * FROM notify_targets WHERE id=?", (id,)); return self._target(t[0]) if t else None
    def del_target(self, id): self.q("DELETE FROM notify_targets WHERE id=?", (id,))

    # users / sessions / api tokens (only hashes of secrets are stored)
    def has_users(self): return bool(self.q("SELECT 1 FROM users LIMIT 1"))
    def set_user(self, name, pw_hash): self.q("INSERT OR REPLACE INTO users VALUES(?,?)", (name, pw_hash))
    def user_pw(self, name): r = self.q("SELECT pw FROM users WHERE name=?", (name,)); return r[0]["pw"] if r else None
    def setup_skipped(self, user): return bool(self.q("SELECT 1 FROM setup_skipped WHERE user=?", (user,)))
    def skip_setup(self, user): self.q("INSERT OR IGNORE INTO setup_skipped VALUES(?)", (user,))
    def add_session(self, sid, user, csrf, expires): self.q("INSERT INTO sessions VALUES(?,?,?,?)", (sid, user, csrf, expires))
    def session(self, sid):
        r = self.q("SELECT * FROM sessions WHERE sid=? AND expires>?", (sid, time.time())); return r[0] if r else None
    def del_session(self, sid): self.q("DELETE FROM sessions WHERE sid=?", (sid,))
    def del_user_sessions(self, user): self.q("DELETE FROM sessions WHERE user=?", (user,))
    def add_token(self, name, sid): self.q("INSERT OR REPLACE INTO api_tokens VALUES(?,?,?)", (name, sid, time.time()))
    def token_ok(self, sid): return bool(self.q("SELECT 1 FROM api_tokens WHERE sid=?", (sid,)))
    def tokens(self): return [r["name"] for r in self.q("SELECT name FROM api_tokens ORDER BY name")]
    def del_token(self, name): self.q("DELETE FROM api_tokens WHERE name=?", (name,))
