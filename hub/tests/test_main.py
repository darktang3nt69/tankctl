import pathlib, sys, tempfile, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from app.__main__ import app_from_env

PW = "unit-test-only-pw"

class EntrypointTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.env = {"TANKCTL_DATA_DIR": self.tmp.name}
    def tearDown(self): self.tmp.cleanup()

    def test_refuses_to_start_open(self):
        with self.assertRaises(SystemExit): app_from_env(self.env)

    def test_password_turns_auth_on_and_data_survives_a_restart(self):
        with TestClient(app_from_env({**self.env, "TANKCTL_ADMIN_PASSWORD": PW})) as c:
            self.assertEqual(c.get("/healthz").status_code, 200)
            self.assertEqual(c.get("/api/v1/tanks").status_code, 401)
        self.assertTrue((pathlib.Path(self.tmp.name) / "hub.db").exists())
        with TestClient(app_from_env(self.env)) as c:        # the user is already stored: no password needed
            self.assertEqual(c.post("/api/v1/auth/login", json={"name": "admin", "password": PW}).status_code, 200)

if __name__ == "__main__": unittest.main()
