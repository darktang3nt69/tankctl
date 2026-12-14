import hashlib, json, pathlib
from jsonschema import Draft202012Validator

# ponytail: reads the repo's contract/ directly; bake it into the image (or generate models, 06 §1) when packaging.
SCHEMA = Draft202012Validator(json.loads((pathlib.Path(__file__).resolve().parents[2] / "contract" / "config.schema.json").read_text()))

def canonical_hash(doc):                      # must match the device (05 §8): content identity, `rev` excluded
    return hashlib.sha256(json.dumps({k: v for k, v in doc.items() if k != "rev"}, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]

def schema_errors(doc):
    return [{"pointer": "/" + "/".join(map(str, e.absolute_path)), "code": e.validator, "message": e.message[:120]} for e in SCHEMA.iter_errors({**doc, "rev": 1})]
