"""Release signing for OTA (04 §12): ECDSA P-256 over the SHA-256 of the image, printed as r || s (64 bytes).
P-256 because the firmware already carries mbedTLS for HTTPS, so checking it costs almost no flash.

  python sign.py keygen KEY.pem      once; writes the private key OUTSIDE the repo and ../ota_pubkey.h for the firmware
  python sign.py KEY.pem IMAGE.bin   prints the base64 signature to paste into the web app's upload form

Uses the openssl command line (ships with Git for Windows), so there is nothing to pip install."""
import base64, hashlib, pathlib, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[2]

def openssl(*args):
    exe = shutil.which("openssl")
    if not exe:
        git = shutil.which("git")
        found = git and next(pathlib.Path(git).resolve().parents[1].glob("**/bin/openssl.exe"), None)
        exe = found or sys.exit("openssl not found; install Git for Windows or OpenSSL")
    return subprocess.run([str(exe), *map(str, args)], capture_output=True)

def checked(*args):
    r = openssl(*args)
    if r.returncode: sys.exit(r.stderr.decode(errors="replace"))
    return r.stdout

def keygen(key, header=HERE.parent / "ota_pubkey.h"):
    key = pathlib.Path(key).resolve()
    if REPO in key.parents: sys.exit("keep the private key outside the repository")
    if key.exists(): sys.exit(f"{key} exists; not overwriting a release key")
    checked("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256", "-out", key)
    raw = checked("pkey", "-in", key, "-pubout", "-outform", "DER")[-65:]       # 0x04 || X || Y
    pathlib.Path(header).write_text("// Public half of the release key (tools/sign.py keygen).\n#include <stdint.h>\n"
                                    f"static const uint8_t OTA_PUBKEY[65] = {{{', '.join(f'0x{b:02x}' for b in raw)}}};\n")

def _with_digest(image, run):
    with tempfile.TemporaryDirectory() as d:
        digest = pathlib.Path(d, "sha256"); digest.write_bytes(hashlib.sha256(pathlib.Path(image).read_bytes()).digest())
        return run(pathlib.Path(d), digest)

def from_der(der):
    """SEQUENCE { INTEGER r, INTEGER s } -> r || s, 32 bytes each. P-256 lengths all fit in one byte."""
    out, i = b"", 2
    for _ in range(2):
        n = der[i + 1]
        out += der[i + 2:i + 2 + n].lstrip(b"\0").rjust(32, b"\0")
        i += 2 + n
    return out

def to_der(raw):
    def integer(v):
        v = v.lstrip(b"\0") or b"\0"
        if v[0] & 0x80: v = b"\0" + v
        return bytes([2, len(v)]) + v
    body = integer(raw[:32]) + integer(raw[32:])
    return bytes([0x30, len(body)]) + body

def sign(key, image):
    return _with_digest(image, lambda d, digest: base64.b64encode(from_der(checked("pkeyutl", "-sign", "-inkey", key, "-in", digest))).decode())

def verify(key, image, sig):
    def run(d, digest):
        (d / "sig").write_bytes(to_der(sig))
        return openssl("pkeyutl", "-verify", "-inkey", key, "-in", digest, "-sigfile", d / "sig").returncode == 0
    return _with_digest(image, run)

if __name__ == "__main__":
    if len(sys.argv) != 3: sys.exit(__doc__)
    if sys.argv[1] == "keygen":
        keygen(sys.argv[2])
        print("Key written. Back it up offline. Rebuild and flash so the device has the public half.")
    else:
        print(sign(sys.argv[1], sys.argv[2]))
