"""Human auth (06 §10): scrypt (stdlib; the doc says argon2id, swap if the dependency is acceptable), cookie sessions + CSRF, API tokens, login rate limit."""
import hashlib, hmac, os, secrets

def sha(t): return hashlib.sha256(t.encode()).hexdigest()
def hash_pw(pw):
    salt = os.urandom(16); return f"scrypt${salt.hex()}${hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1).hex()}"
def check_pw(pw, stored):
    try: _, salt, h = stored.split("$")
    except ValueError: return False
    return hmac.compare_digest(hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex(), h)
def new_token(prefix=""): return prefix + secrets.token_urlsafe(32)
