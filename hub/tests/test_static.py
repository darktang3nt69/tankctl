"""What the SPA needs from the hub: device state in the tank list, and static serving with SPA fallback (07 §1.6)."""
import pathlib, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from test_hub import SimServer, free_port, wait, START, create_sim
from app.main import create_app

class Static(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup); root = pathlib.Path(d.name)
        (root / "secret.txt").write_text("no"); self.web = web = root / "dist"; (web / "assets").mkdir(parents=True)
        (web / "index.html").write_text("<html>spa</html>"); (web / "assets" / "app-1.js").write_text("js")
        self.c = TestClient(create_app(":memory:", static_dir=str(web)))

    def test_assets_are_long_cached_and_index_is_not(self):
        r = self.c.get("/assets/app-1.js"); self.assertEqual(r.text, "js"); self.assertIn("immutable", r.headers["cache-control"])
        r = self.c.get("/"); self.assertIn("spa", r.text); self.assertEqual(r.headers["cache-control"], "no-cache")

    def test_built_files_are_compressed_for_browsers_that_ask(self):
        r = self.c.get("/assets/app-1.js", headers={"Accept-Encoding": "gzip"})
        self.assertEqual((r.headers.get("content-encoding"), r.text), ("gzip", "js")); self.assertIn("immutable", r.headers["cache-control"]); self.assertIn("javascript", r.headers["content-type"])
        plain = self.c.get("/assets/app-1.js", headers={"Accept-Encoding": "identity"})
        self.assertNotIn("content-encoding", plain.headers); self.assertEqual(plain.text, "js")
        for x in (r, plain): self.assertEqual(x.headers["vary"], "Accept-Encoding")      # a cache in between must not hand one to the other
        self.assertNotIn("content-encoding", self.c.get("/healthz", headers={"Accept-Encoding": "gzip"}).headers)

    def test_smaller_copies_made_by_the_build_are_preferred(self):
        (self.web / "assets" / "app-1.js.br").write_bytes(b"packed")
        with self.c.stream("GET", "/assets/app-1.js", headers={"Accept-Encoding": "gzip, br"}) as r:
            self.assertEqual((r.headers["content-encoding"], b"".join(r.iter_raw())), ("br", b"packed"))
            self.assertIn("javascript", r.headers["content-type"]); self.assertEqual(r.headers["vary"], "Accept-Encoding"); self.assertIn("immutable", r.headers["cache-control"])
        self.assertEqual(self.c.get("/assets/app-1.js", headers={"Accept-Encoding": "gzip"}).text, "js")

    def test_client_routes_fall_back_to_index_but_api_does_not(self):
        self.assertIn("spa", self.c.get("/tanks/tank1").text)
        r = self.c.get("/api/v1/nope"); self.assertEqual(r.status_code, 404); self.assertNotIn("spa", r.text)

    def test_no_path_traversal(self):
        for p in ("/..%2fsecret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt"):
            self.assertNotEqual(self.c.get(p).text, "no", p)

class ListState(unittest.TestCase):
    def test_tank_list_carries_device_state(self):
        sim = SimServer(free_port(), create_sim(token="tok", device_id="tank1", start_utc=START)); self.addCleanup(sim.stop)
        with TestClient(create_app(":memory:", backoff=(0.05, 0.1))) as c:
            c.post("/api/v1/tanks", json={"id": "tank1", "address": sim.url, "token": "tok"})
            wait(lambda: c.get("/api/v1/tanks/tank1").json()["status"] == "online", "online")
            t = c.get("/api/v1/tanks").json()["tanks"][0]
            self.assertIn("water_temp", t["state"]["sensors"])

if __name__ == "__main__":
    unittest.main()
