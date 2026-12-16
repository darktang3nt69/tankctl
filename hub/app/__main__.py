"""Run the hub: `python -m app`. Settings come from the environment (used by the container image)."""
import os, pathlib, sys
import uvicorn
from .main import create_app
from .store import Store

def app_from_env(env):
    data = pathlib.Path(env.get("TANKCTL_DATA_DIR", "data")); data.mkdir(parents=True, exist_ok=True)
    db, password = str(data / "hub.db"), env.get("TANKCTL_ADMIN_PASSWORD") or None
    if not password and not Store(db).has_users():      # create_app would serve an open API: never do that from a deployment
        sys.exit("Set TANKCTL_ADMIN_PASSWORD for the first start.")
    return create_app(db, admin_password=password, secure_cookie=env.get("TANKCTL_SECURE_COOKIE") == "1", static_dir=env.get("TANKCTL_STATIC_DIR"), backup_dir=data / "backups",
                      firmware_dir=data / "firmware", public_url=env.get("TANKCTL_HUB_URL"))

if __name__ == "__main__":
    uvicorn.run(app_from_env(os.environ), host="0.0.0.0", port=int(os.environ.get("TANKCTL_PORT", "8080")))
