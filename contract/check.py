"""Run every fixture against config.schema.json and compare with fixtures/expected.json.
usage: python contract/check.py   (needs: pip install jsonschema)
Entries with "semantic": false are schema-valid but must be rejected by the core/hub semantic validator (not tested here)."""
import json, pathlib, sys
from jsonschema import Draft202012Validator

root = pathlib.Path(__file__).parent
schema = json.loads((root / "config.schema.json").read_text())
Draft202012Validator.check_schema(schema)
v = Draft202012Validator(schema)
expected = json.loads((root / "fixtures/expected.json").read_text())
bad = 0
for name, exp in expected.items():
    errs = sorted(v.iter_errors(json.loads((root / "fixtures" / name).read_text())), key=lambda e: list(e.path))
    ok = (not errs) == exp["schema"]
    bad += not ok
    detail = "" if not errs else "  -> /" + "/".join(map(str, errs[0].path)) + ": " + errs[0].message[:70]
    print("ok  " if ok else "FAIL", name, detail)
extra = {p.name for p in (root / "fixtures").glob("config.*.json")} - expected.keys()
if extra:
    print("FAIL fixtures missing from expected.json:", sorted(extra)); bad += 1
sys.exit(1 if bad else 0)
