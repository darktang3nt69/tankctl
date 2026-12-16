"""Editing a tank, notes, and rule limits that can be cleared."""
import pathlib, sys, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parent), str(pathlib.Path(__file__).resolve().parents[1])]
from test_settings import Api

class Features(Api):
    def setUp(self):
        super().setUp()
        self.hub.post("/api/v1/tanks", json={"id": "ed1", "name": "Old", "address": "http://127.0.0.1:9", "token": "secret-tok"})
    def test_edit_name_and_address_keeps_token_unless_given(self):
        r = self.hub.patch("/api/v1/tanks/ed1", json={"name": "New", "address": "http://127.0.0.1:10/"}); self.assertEqual(r.status_code, 200, r.text)
        t = self.st.tank("ed1"); self.assertEqual((t["name"], t["address"], t["token"]), ("New", "http://127.0.0.1:10", "secret-tok"))
        self.hub.patch("/api/v1/tanks/ed1", json={"token": "other"}); self.assertEqual(self.st.tank("ed1")["token"], "other")
        self.assertNotIn("token", self.hub.get("/api/v1/tanks").text)
    def test_edit_refuses_bad_values_and_unknown_tanks(self):
        for bad in ({"address": "nope"}, {"name": ""}, {"name": 5}, {"token": ""}): self.assertEqual(self.hub.patch("/api/v1/tanks/ed1", json=bad).status_code, 422, bad)
        self.assertEqual(self.hub.patch("/api/v1/tanks/nope", json={"name": "x"}).status_code, 404)
    def test_notes_are_added_listed_and_removed(self):
        r = self.hub.post("/api/v1/tanks/ed1/notes", json={"kind": "water_change", "text": "30%"}); self.assertEqual(r.status_code, 201, r.text)
        ev = self.hub.get("/api/v1/tanks/ed1/events?type=note").json()["events"]
        self.assertEqual((ev[0]["data"], ev[0]["source"]), ({"kind": "water_change", "text": "30%"}, "user"))
        self.assertEqual(self.hub.delete(f"/api/v1/tanks/ed1/notes/{ev[0]['id']}").status_code, 200)
        self.assertEqual(self.hub.get("/api/v1/tanks/ed1/events?type=note").json()["events"], [])
        for bad in ({"kind": "nope"}, {"kind": "other", "text": "x" * 201}, {"kind": "other", "text": 5}): self.assertEqual(self.hub.post("/api/v1/tanks/ed1/notes", json=bad).status_code, 422, bad)
    def test_a_limit_can_be_cleared(self):                                     # the page sends null for an empty box
        rid = next(r["id"] for r in self.hub.get("/api/v1/alerts/rules").json()["rules"] if r["type"] == "temp_range")
        r = self.hub.patch(f"/api/v1/alerts/rules/{rid}", json={"params": {"min_c": None, "max_c": 28}}); self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.hub.patch(f"/api/v1/alerts/rules/{rid}", json={"params": {"for_s": None}}).status_code, 422)

if __name__ == "__main__": unittest.main()
