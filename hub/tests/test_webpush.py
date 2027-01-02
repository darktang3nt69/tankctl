import json, pathlib, sys, tempfile, unittest
sys.path[:0] = [str(pathlib.Path(__file__).resolve().parents[1])]
from fastapi.testclient import TestClient
from app import webpush
from app.main import create_app

SUB = {"endpoint": "https://push.example.net/x", "keys": {"p256dh": webpush.b64(webpush.point(webpush.load(webpush.new_key()))), "auth": "BTBZMqHH6r4Tts7J_aSIgg"}}

class WebPush(unittest.TestCase):
    def test_rfc8291_appendix_a(self):
        body = webpush.encrypt(b"When I grow up, I want to be a watermelon",
            "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg",
            sender=webpush.load("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), salt=webpush.unb64("DGv6ra1nlYgDCS1FRnbzlw"))
        self.assertEqual(webpush.b64(body), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")

    def test_vapid_names_the_push_service(self):
        h = webpush.authorization("https://push.example.net/send/abc", webpush.new_key(), now=1000)
        claims = json.loads(webpush.unb64(h.split("t=")[1].split(".")[1]))
        self.assertEqual((claims["aud"], claims["exp"]), ("https://push.example.net", 44200))

    def test_only_a_real_subscription_is_kept(self):
        key = webpush.b64(webpush.point(webpush.load(webpush.new_key())))
        good = {"endpoint": "https://push.example.net/x", "keys": {"p256dh": key, "auth": "BTBZMqHH6r4Tts7J_aSIgg"}}
        self.assertTrue(webpush.valid(good))
        for bad in ({}, None, {**good, "endpoint": "http://192.168.2.5/x"}, {**good, "keys": {"p256dh": "AAAA", "auth": "AAAA"}}):
            self.assertFalse(webpush.valid(bad))

class Api(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.client = TestClient(create_app(str(pathlib.Path(self.dir.name) / "hub.db"))); self.client.__enter__()
    def tearDown(self): self.client.__exit__(None, None, None); self.dir.cleanup()

    def test_a_device_subscribes_and_the_key_is_not_in_the_settings(self):
        c = self.client
        key = c.get("/api/v1/push/key").json()["key"]
        self.assertEqual((len(webpush.unb64(key)), c.get("/api/v1/push/key").json()["key"]), (65, key))
        add = lambda config: c.post("/api/v1/notify/targets", json={"kind": "webpush", "name": "Phone", "config": config}).status_code
        self.assertEqual((add({**SUB, "extra": 1}), add(SUB), add({"endpoint": "http://x"})), (201, 409, 422))
        self.assertNotIn("vapid", c.get("/api/v1/settings").text)

    def test_a_water_test_keeps_its_values(self):
        c = self.client; c.post("/api/v1/tanks", json={"id": "a", "name": "A", "address": "http://127.0.0.1:1", "token": "t"})
        note = lambda **b: c.post("/api/v1/tanks/a/notes", json=b).status_code
        self.assertEqual(note(kind="water_test", values={"ph": 7.2, "nitrate": 20}), 201)
        self.assertEqual((note(kind="water_test"), note(kind="water_test", values={"ph": 15}), note(kind="feeding", values={"ph": 7})), (422, 422, 422))
        self.assertEqual(c.get("/api/v1/tanks/a/events?type=note").json()["events"][0]["data"], {"kind": "water_test", "text": "", "ph": 7.2, "nitrate": 20})

if __name__ == "__main__": unittest.main()
