"""Web Push: the message encryption (RFC 8291, aes128gcm) and the VAPID signature (RFC 8292) that push services require."""
import base64, hashlib, hmac, json, os, time
from urllib.parse import urlparse
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

def b64(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def unb64(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
def point(key): return key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
def load(scalar): return ec.derive_private_key(int.from_bytes(unb64(scalar), "big"), ec.SECP256R1())
def new_key(): return b64(ec.generate_private_key(ec.SECP256R1()).private_numbers().private_value.to_bytes(32, "big"))
def _mac(k, m): return hmac.new(k, m, hashlib.sha256).digest()

def encrypt(plain, p256dh, auth, sender=None, salt=None):
    """`p256dh` and `auth` are the browser's subscription keys. `sender` and `salt` are fixed only by the test."""
    ua = unb64(p256dh); sender = sender or ec.generate_private_key(ec.SECP256R1()); salt = salt or os.urandom(16)
    mine = point(sender)
    shared = sender.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua))
    ikm = _mac(_mac(unb64(auth), shared), b"WebPush: info\0" + ua + mine + b"\x01")
    prk = _mac(salt, ikm)
    key, nonce = _mac(prk, b"Content-Encoding: aes128gcm\0\x01")[:16], _mac(prk, b"Content-Encoding: nonce\0\x01")[:12]
    return salt + (4096).to_bytes(4, "big") + bytes([len(mine)]) + mine + AESGCM(key).encrypt(nonce, plain + b"\x02", None)

def authorization(endpoint, scalar, now=None):
    u = urlparse(endpoint); key = load(scalar)
    # the contact address is a placeholder on purpose: push services require one, and they need not learn who runs this hub
    claims = {"aud": f"{u.scheme}://{u.netloc}", "exp": int(now or time.time()) + 12 * 3600, "sub": "mailto:admin@example.com"}
    head = ".".join(b64(json.dumps(x, separators=(",", ":")).encode()) for x in ({"typ": "JWT", "alg": "ES256"}, claims))
    r, s = decode_dss_signature(key.sign(head.encode(), ec.ECDSA(hashes.SHA256())))
    return f"vapid t={head}.{b64(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}, k={b64(point(key))}"

def valid(config):
    """Is this a subscription a browser handed out? Checked before it is stored."""
    try:
        k = config["keys"]
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), unb64(k["p256dh"]))
        return urlparse(config["endpoint"]).scheme == "https" and len(config["endpoint"]) <= 1000 and len(unb64(k["auth"])) == 16
    except (KeyError, TypeError, ValueError): return False
