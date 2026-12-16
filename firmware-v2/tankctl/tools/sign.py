"""Release signing for OTA (04 §12): Ed25519 over the raw 32-byte SHA-256 of the image.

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
    checked("genpkey", "-algorithm", "ed25519", "-out", key)
    raw = checked("pkey", "-in", key, "-pubout", "-outform", "DER")[-32:]
    pathlib.Path(header).write_text("// Public half of the release key (tools/sign.py keygen).\n#include <stdint.h>\n"
                                    f"static const uint8_t OTA_PUBKEY[32] = {{{', '.join(f'0x{b:02x}' for b in raw)}}};\n")

def _with_digest(image, run):
    with tempfile.TemporaryDirectory() as d:
        digest = pathlib.Path(d, "sha256"); digest.write_bytes(hashlib.sha256(pathlib.Path(image).read_bytes()).digest())
        return run(pathlib.Path(d), digest)

def sign(key, image):
    return _with_digest(image, lambda d, digest: base64.b64encode(checked("pkeyutl", "-sign", "-inkey", key, "-rawin", "-in", digest)).decode())

def verify(key, image, sig):
    def run(d, digest):
        (d / "sig").write_bytes(sig)
        return openssl("pkeyutl", "-verify", "-inkey", key, "-rawin", "-in", digest, "-sigfile", d / "sig").returncode == 0
    return _with_digest(image, run)

if __name__ == "__main__":
    if len(sys.argv) != 3: sys.exit(__doc__)
    if sys.argv[1] == "keygen":
        keygen(sys.argv[2])
        print("Key written. Back it up offline. Rebuild and flash so the device has the public half.")
    else:
        print(sign(sys.argv[1], sys.argv[2]))
