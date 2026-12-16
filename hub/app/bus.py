"""In-process fan-out to browser WS clients (06 §1, §10). Samples drop for slow clients; relay/alert/config never do."""
import asyncio, time
from collections import deque
from .alerts.engine import iso

class Client:
    def __init__(self): self.q, self.ev, self.tanks, self.dead = deque(), asyncio.Event(), None, False

class Bus:
    def __init__(self): self.clients = set()
    def add(self): c = Client(); self.clients.add(c); return c
    def remove(self, c): self.clients.discard(c)
    def publish(self, tank_id, type_, data):
        m = {"v": 1, "type": type_, "tank_id": tank_id, "ts": iso(time.time()), "data": data}
        for c in self.clients:
            if c.tanks is not None and tank_id not in c.tanks: continue
            if type_ == "sample" and len(c.q) >= 100: continue
            if len(c.q) >= 1000: c.dead = True; continue          # ponytail: a client 1000 messages behind is disconnected, it resyncs via REST
            c.q.append(m); c.ev.set()
