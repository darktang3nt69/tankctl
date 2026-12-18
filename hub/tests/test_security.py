"""Browser-facing hardening: framing, sniffing, referrers; and bad input to the alert-rule endpoint."""
import pathlib, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app.main import create_app


class Hardening(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.addCleanup(self.tmp.cleanup)
        web = pathlib.Path(self.tmp.name) / "web"; web.mkdir(); (web / "index.html").write_text("<!doctype html><title>x</title>")
        self.hub = TestClient(create_app(str(pathlib.Path(self.tmp.name) / "hub.db"), admin_password="unit-test-only-pw", static_dir=str(web), tick_s=3600)); self.hub.__enter__()
        self.addCleanup(self.hub.__exit__, None, None, None)

    def check(self, r):
        self.assertEqual(r.headers["x-content-type-options"], "nosniff"); self.assertEqual(r.headers["x-frame-options"], "DENY")
        self.assertIn("frame-ancestors 'none'", r.headers["content-security-policy"]); self.assertEqual(r.headers["referrer-policy"], "same-origin")

    def test_the_page_cannot_be_framed(self): self.check(self.hub.get("/"))
    def test_nor_the_api_when_signed_out(self): r = self.hub.get("/api/v1/tanks"); self.assertEqual(r.status_code, 401); self.check(r)
    def test_nor_the_health_check(self): self.check(self.hub.get("/healthz"))

    def test_rule_targets_must_be_a_list_of_numbers(self):
        r = self.hub.post("/api/v1/auth/login", json={"name": "admin", "password": "unit-test-only-pw"}); self.hub.headers["X-TankCtl-CSRF"] = r.json()["csrf"]
        for bad in (5, "a", ["a"], [True], {"1": 1}):
            r = self.hub.post("/api/v1/alerts/rules", json={"name": "n", "type": "temp_range", "notify_targets": bad}); self.assertEqual(r.status_code, 422, bad)
        self.assertEqual(self.hub.post("/api/v1/alerts/rules", json={"name": "n", "type": "temp_range", "notify_targets": [1]}).status_code, 201)
        rid = self.hub.get("/api/v1/alerts/rules").json()["rules"][-1]["id"]
        self.assertEqual(self.hub.patch(f"/api/v1/alerts/rules/{rid}", json={"notify_targets": "x"}).status_code, 422)
        self.assertEqual(self.hub.patch(f"/api/v1/alerts/rules/{rid}", json={"notify_targets": None}).status_code, 200)


if __name__ == "__main__": unittest.main()
