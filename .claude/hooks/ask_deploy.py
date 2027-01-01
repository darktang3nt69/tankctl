"""Claude Code PreToolUse hook: flashing a board, changing the cluster and pushing an image are deliberate steps (CLAUDE.md), so ask."""
import json, re, sys

RULES = (("flashes a board", r"build\.ps1\b[^\n;&|]*-Port\b|arduino-cli[^\n;&|]*\bupload\b|\besptool\b"),
         ("changes the cluster", r"\bkubectl\b(?![^\n;&|]*--dry-run)[^\n;&|]*\s(apply|delete|set|patch|replace|scale|rollout\s+(restart|undo))\b"),
         ("pushes an image", r"\bdocker\b[^\n;&|]*(\spush\b|--push\b)"))

def why(command): return [name for name, pattern in RULES if re.search(pattern, command, re.I)]

if __name__ == "__main__":
    if "--self-test" in sys.argv:
        assert why("pwsh firmware-v2/tankctl/build.ps1 -Version 3.0.9 -Port COM5") and why("kubectl -n tankctl apply -k deploy/k8s/hub")
        assert why("docker buildx build -t x --push .")
        assert not why("pwsh firmware-v2/tankctl/build.ps1 -Version 3.0.9") and not why("kubectl apply --dry-run=server -k deploy/k8s/hub")
        assert not why("kubectl -n tankctl get pod") and not why("git push")
        print("ok"); sys.exit()
    found = why(str(json.load(sys.stdin).get("tool_input", {}).get("command", "")))
    if found:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": "This " + " and ".join(found) + "."}}))
