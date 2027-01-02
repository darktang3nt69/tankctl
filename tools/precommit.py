"""git pre-commit: no hardcoded secrets, linters on what changed, and the contract check when contract/ changes.

Install once per clone:  printf '#!/bin/sh\nexec python tools/precommit.py\n' > .git/hooks/pre-commit
A line that is meant to look like this carries the words  allow-secret."""
import re, shutil, subprocess, sys

SECRETS = [re.compile(p, re.I) for p in (
    r"""(pass(word|wd)?|psk|secret|token|api_?key)\w*["']?\s*[:=]\s*["'][^"'\s${}<>()]{8,}["']""",
    r"""#define\s+\w*(PASS|SSID|TOKEN|SECRET|PSK)\w*\s+"[^"]+\"""",
    r"""WiFi\.begin\(\s*"[^"]+"\s*,\s*"[^"]+\"""",
    r"discord(app)?\.com/api/webhooks/\d{10,}/[\w-]{20,}",
    r"gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}",
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
)]
HARMLESS = re.compile(r"allow-secret|dev-only|test-only|example|changeme|placeholder|your[-_]", re.I)
SKIP = re.compile(r"(^|/)tests?/|(^|/)test_|\.test\.|^\.claude/skills/")      # tests use made-up values; skills are other people's docs

def leaks(diff):
    """The added lines of a unified diff that look like a secret, as 'file: line'."""
    found, path = [], ""
    for line in diff.splitlines():
        if line.startswith("+++ "): path = line[6:]
        elif line.startswith("+") and not SKIP.search(path) and not HARMLESS.search(line) and any(p.search(line) for p in SECRETS):
            found.append(f"{path}: {line[1:].strip()[:60]}...")
    return found

def git(*a): return subprocess.run(["git", *a], capture_output=True, text=True, encoding="utf-8", errors="replace", check=True).stdout

def main():
    # ponytail: the linters read the working files, not the staged copy; stash around them if that ever bites
    files = git("diff", "--cached", "--name-only", "--diff-filter=ACMR").splitlines()
    bad = leaks(git("diff", "--cached", "-U0", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"))
    for x in bad: print("possible secret:", x)
    ok = not bad
    def run(cmd, cwd="."):
        nonlocal ok
        exe = shutil.which(cmd[0])
        if not exe or subprocess.run([exe, *cmd[1:]], cwd=cwd).returncode: ok = False; print("failed:", " ".join(cmd))
    py = [f for f in files if f.endswith(".py")]
    if py: run([sys.executable, "-m", "ruff", "check", *py])
    if any(re.match(r"web/(src|public)/.*\.[jt]sx?$", f) for f in files): run(["npm", "run", "--silent", "lint"], "web")
    if any(f.startswith("contract/") for f in files): run([sys.executable, "contract/check.py"])
    if not ok: print("Commit stopped. Fix the above, or  git commit --no-verify  if you are sure.")
    return 0 if ok else 1

def self_test():
    d = lambda path, line: leaks(f"+++ b/{path}\n+{line}")
    assert d("firmware-v2/tankctl/x.cpp", 'WiFi.begin("HomeNet", "hunter2hunter2");')            # allow-secret
    assert d("hub/app/x.py", 'API_TOKEN = "9f8a7b6c5d4e3f2a1b0c"')                               # allow-secret
    assert d("a.h", '#define WIFI_PASS "abc12345"')                                              # allow-secret
    assert not d("hub/app/x.py", 'token = request.headers["authorization"]')
    assert not d("hub/tests/test_x.py", 'password = "unit-test-only-pw"')
    assert not d(".claude/skills/x/a.md", 'secret_key="internal-value"')      # allow-secret
    assert not d("hub/dev.py", 'DEV_PASSWORD = "tankctl-dev-only"')
    print("ok")

if __name__ == "__main__": sys.exit(self_test() if "--self-test" in sys.argv else main())
