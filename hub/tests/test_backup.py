import pathlib, sqlite3, sys, tempfile, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from app.__main__ import app_from_env
from app.store import Store

class BackupTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.dir = pathlib.Path(self.tmp.name)
    def tearDown(self): self.tmp.cleanup()

    def test_copy_is_a_usable_database_made_once_per_day(self):
        st = Store(str(self.dir / "hub.db")); st.add_tank("tank1", "One", "http://x", "tok")
        out = st.backup(self.dir / "backups", "20261215")
        db = sqlite3.connect(out); self.assertEqual(db.execute("SELECT name FROM tanks").fetchone()[0], "One"); db.close()
        st.add_tank("tank2", "Two", "http://y", "tok")
        self.assertIsNone(st.backup(self.dir / "backups", "20261215"))     # that day is done: keep the first copy

    def test_only_the_newest_copies_are_kept(self):
        st = Store(str(self.dir / "hub.db"))
        for day in range(1, 6): st.backup(self.dir / "backups", f"2026120{day}", keep=3)
        self.assertEqual(sorted(p.name for p in (self.dir / "backups").iterdir()), ["hub-20261203.db", "hub-20261204.db", "hub-20261205.db"])

    def test_the_deployed_hub_backs_up_on_start(self):
        with TestClient(app_from_env({"TANKCTL_DATA_DIR": str(self.dir), "TANKCTL_ADMIN_PASSWORD": "unit-test-only-pw"})):
            self.assertEqual(len(list((self.dir / "backups").glob("hub-*.db"))), 1)

if __name__ == "__main__": unittest.main()
