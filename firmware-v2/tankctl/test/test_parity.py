"""The device must hash a config exactly as the hub does, and the hub must accept what tools/sign.py prints. Run via run_tests.ps1."""
import base64, glob, json, pathlib, subprocess, sys, tempfile, unittest

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(HERE.parent / "tools"), str(ROOT / "hub")]
import sign
from app.config import canonical_hash
EXE = HERE.parent / "build" / "host" / "test_logic.exe"

def device_canon(text):
    with tempfile.TemporaryDirectory() as d:
        f = pathlib.Path(d, "c.json"); f.write_bytes(text.encode())
        return subprocess.run([str(EXE), "canon", str(f)], capture_output=True, check=True).stdout.decode()

class Parity(unittest.TestCase):
    def test_canonical_matches_hub(self):
        docs = [json.loads(pathlib.Path(p).read_text()) for p in glob.glob(str(ROOT / "contract/fixtures/config.*.json"))]
        docs.append({"rev": 9, "z": [0.0, -1.5, 1e-07, 12345678901], "a": {"é": "ü ☃ \U0001f420 \" \\ \n \x7f /", "B": None}})
        for doc in docs:
            want = json.dumps({k: v for k, v in doc.items() if k != "rev"}, sort_keys=True, separators=(",", ":"))
            for ascii_on_wire in (True, False):                      # httpx sends raw UTF-8
                self.assertEqual(device_canon(json.dumps(doc, ensure_ascii=ascii_on_wire, separators=(",", ":"))), want)
        self.assertEqual(len(canonical_hash(docs[0])), 16)

class Signing(unittest.TestCase):
    def test_sign_and_verify(self):
        with tempfile.TemporaryDirectory() as d:
            key, header, image = pathlib.Path(d, "k.pem"), pathlib.Path(d, "pub.h"), pathlib.Path(d, "fw.bin")
            sign.keygen(key, header)
            self.assertIn("OTA_PUBKEY[65] = {0x04, ", header.read_text())      # uncompressed P-256 point
            image.write_bytes(b"\xe9" + bytes(range(256)) * 16)
            sig = base64.b64decode(sign.sign(key, image), validate=True)
            self.assertEqual(len(sig), 64)
            self.assertTrue(sign.verify(key, image, sig))
            for _ in range(20):                      # r and s vary in length in DER; the device wants exactly 32 + 32
                again = base64.b64decode(sign.sign(key, image))
                self.assertEqual(len(again), 64); self.assertTrue(sign.verify(key, image, again))
            pub, der = pathlib.Path(d, "pub.pem"), pathlib.Path(d, "sig.der")      # openssl agrees it signs sha256(image)
            sign.checked("pkey", "-in", key, "-pubout", "-out", pub); der.write_bytes(sign.to_der(sig))
            self.assertEqual(sign.openssl("dgst", "-sha256", "-verify", pub, "-signature", der, image).returncode, 0)
            image.write_bytes(b"\xe9tampered")
            self.assertFalse(sign.verify(key, image, sig))
            with self.assertRaises(SystemExit): sign.keygen(key, header)          # never overwrite a key
        with self.assertRaises(SystemExit): sign.keygen(ROOT / "nope.pem", header)   # never inside the repo

if __name__ == "__main__": unittest.main()
