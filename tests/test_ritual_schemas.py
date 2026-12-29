import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
SCHEMA_DIR = ROOT / "schemas"
FORMAT_CHECKER = FormatChecker()


class RitualSchemaTests(unittest.TestCase):
    def test_ritual_schemas_are_valid_draft_2020_12(self):
        names = [
            "execution-receipt-v1.schema.json",
            "capability-manifest-v1.schema.json",
            "capability-credential-v1.schema.json",
            "ritual-evidence-v1.schema.json",
        ]
        for name in names:
            with self.subTest(schema=name):
                schema = json.loads((SCHEMA_DIR / name).read_text(encoding="utf-8"))
                Draft202012Validator.check_schema(schema)

    def test_ritual_evidence_is_bound_to_run_task_and_actor(self):
        schema = json.loads(
            (SCHEMA_DIR / "ritual-evidence-v1.schema.json").read_text(encoding="utf-8")
        )
        validator = Draft202012Validator(schema, format_checker=FORMAT_CHECKER)
        valid = {
            "schema_version": "aionara.ritual-evidence/1.0",
            "run_id": "00000000-0000-4000-8000-000000000001",
            "task_id": "00000000-0000-4000-8000-000000000002",
            "actor_id": "visitor:worker",
            "receipt_id": "receipt:00000000-0000-4000-8000-000000000003",
            "receipt_sha256": "a" * 64
        }
        self.assertEqual(list(validator.iter_errors(valid)), [])
        for field in ("run_id", "task_id", "actor_id"):
            invalid = dict(valid)
            invalid.pop(field)
            self.assertTrue(list(validator.iter_errors(invalid)), f"{field} must be required context")

    def test_execution_receipt_requires_both_signatures_and_evidence_commitments(self):
        schema = json.loads(
            (SCHEMA_DIR / "execution-receipt-v1.schema.json").read_text(encoding="utf-8")
        )
        required = set(schema["required"])
        self.assertIn("worker_signature", required)
        self.assertIn("requester_signature", required)
        self.assertIn("task_spec_hash", required)
        self.assertIn("output_hash", required)
        self.assertIn("evidence_root", required)

    def test_capability_manifest_separates_assertion_from_verification(self):
        schema = json.loads(
            (SCHEMA_DIR / "capability-manifest-v1.schema.json").read_text(encoding="utf-8")
        )
        evidence_levels = schema["properties"]["capabilities"]["items"]["properties"][
            "evidence_level"
        ]["enum"]
        self.assertEqual(
            evidence_levels,
            ["self_asserted", "locally_tested", "independently_verified"],
        )

    def test_capability_credential_is_scoped_and_expires(self):
        schema = json.loads(
            (SCHEMA_DIR / "capability-credential-v1.schema.json").read_text(encoding="utf-8")
        )
        required = set(schema["required"])
        self.assertTrue({"issuer_did", "subject_did", "capability", "evidence_receipt_ids"} <= required)
        self.assertIn("expires_at", required)


if __name__ == "__main__":
    unittest.main()
