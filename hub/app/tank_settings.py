"""A tank's own settings: what differs from the global ones (quiet hours, reminders, retention, where its alerts go, snooze)."""
import time
from fastapi import Request
from .settings import problems

def register(app, hub, B, err):
    st = hub.store

    def view(id):
        o = st.tank_overrides(id)
        return {"global": {**st.get_settings(), "notify_targets": None}, "overrides": o, "effective": st.settings_for(id), "snooze_until": o.get("snooze_until", 0)}

    @app.get(B + "/tanks/{id}/settings")
    def get_tank_settings(id: str):
        if not st.tank(id): return err(404, "unknown_tank", f"no tank {id}")
        return view(id)

    @app.put(B + "/tanks/{id}/settings")
    async def put_tank_settings(id: str, request: Request):
        if not st.tank(id): return err(404, "unknown_tank", f"no tank {id}")
        try: b = await request.json()
        except ValueError: b = None
        if not isinstance(b, dict): return err(422, "validation_failed", "settings must be an object")
        bad = problems(b, tank=True)
        known = {t["id"] for t in st.targets()}
        if isinstance(b.get("notify_targets"), list) and not set(b["notify_targets"]) <= known and "notify_targets" not in bad: bad.append("notify_targets")
        if bad: return err(422, "validation_failed", "settings rejected", fields=bad)
        if "snooze_hours" in b:                                           # the browser's clock is not trusted: the end time is worked out here
            h = b.pop("snooze_hours"); b["snooze_until"] = int(time.time() + h * 3600) if h else None
        st.set_tank_settings(id, b); return view(id)

    @app.delete(B + "/tanks/{id}/settings")
    def reset_tank_settings(id: str):
        if not st.tank(id): return err(404, "unknown_tank", f"no tank {id}")
        st.set_tank_settings(id, {k: None for k in st.tank_overrides(id)}); return view(id)
