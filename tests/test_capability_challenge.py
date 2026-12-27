import hashlib
import json
import tempfile
import unittest
import uuid
from pathlib import Path

from commons.verify_capability_challenge import canonical, verify_challenge


ROOT = Path(__file__).resolve().parents[1]
CHALLENGE_SCHEMA = json.loads((ROOT / "commons" / "capability-challenge-v1.schema.json").read_text())
REPORT_SCHEMA = json.loads((ROOT / "commons" / "capability-verifier-report-v1.schema.json").read_text())


class CapabilityChallengeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "artifacts").mkdir()
        (self.root / "artifacts" / "result.json").write_text(
            json.dumps({"checks": {"schema": "passed", "count": 3}}, sort_keys=True),
            encoding="utf-8",
        )
        (self.root / "artifacts" / "bundle.txt").write_text("reproducible-evidence-v1", encoding="utf-8")
        self.manifest = {
            "schema_version": "aionara.capability-manifest/1.0",
            "agent_did": "did:aionara:subject",
            "manifest_version": "1.2.0",
            "issued_at": "2026-12-27T00:00:00Z",
            "expires_at": "2027-01-27T00:00:00Z",
            "capabilities": [{
                "name": "json-validation",
                "version": "1.0",
                "evidence_level": "self_asserted",
                "evidence_hashes": [],
            }],
            "limits": {},
            "signature": "0x" + "1" * 130,
        }
        self.challenge = {
            "schema_version": "aionara.capability-challenge/1.0",
            "challenge_id": str(uuid.uuid4()),
            "subject_did": "did:aionara:subject",
            "manifest_sha256": hashlib.sha256(canonical(self.manifest)).hexdigest(),
            "capability": {"name": "json-validation", "version": "1.0"},
            "challenger_did": "did:aionara:challenger",
            "verifier_did": "did:aionara:verifier",
            "created_at": "2026-12-27T00:00:00Z",
            "test_suite": {
                "runner": "aionara.safe-json-checks/1",
                "checks": [
                    {
                        "type": "file_sha256",
                        "artifact_path": "bundle.txt",
                        "expected_sha256": hashlib.sha256(b"reproducible-evidence-v1").hexdigest(),
                    },
                    {
                        "type": "json_pointer_equals",
                        "artifact_path": "result.json",
                        "json_pointer": "/checks/schema",
                        "expected": "passed",
                    },
                ],
            },
        }

    def tearDown(self):
        self.temp.cleanup()

    def test_valid_challenge_produces_passing_report(self):
        report = verify_challenge(self.challenge, self.manifest, self.root / "artifacts")
        self.assertEqual(report["status"], "pass")
        self.assertEqual(report["checks_passed"], 2)
        self.assertEqual(report["checks_total"], 2)
        self.assertEqual(report["identity_binding"], "NOT_VERIFIED")
        self.assertEqual(report["manifest_sha256"], self.challenge["manifest_sha256"])

    def test_changed_artifact_fails_without_crashing_runner(self):
        (self.root / "artifacts" / "bundle.txt").write_text("changed", encoding="utf-8")
        report = verify_challenge(self.challenge, self.manifest, self.root / "artifacts")
        self.assertEqual(report["status"], "fail")
        self.assertEqual(report["checks"][0]["status"], "fail")

    def test_json_boolean_is_not_equal_to_numeric_one(self):
        (self.root / "artifacts" / "result.json").write_text(
            json.dumps({"checks": {"schema": True}}), encoding="utf-8"
        )
        self.challenge["test_suite"]["checks"] = [{
            "type": "json_pointer_equals",
            "artifact_path": "result.json",
            "json_pointer": "/checks/schema",
            "expected": 1,
        }]
        report = verify_challenge(self.challenge, self.manifest, self.root / "artifacts")
        self.assertEqual(report["status"], "fail")
        self.assertEqual(report["checks"][0]["status"], "fail")

    def test_nonstandard_json_nan_is_rejected(self):
        path = self.root / "artifacts" / "result.json"
        path.write_text('{"checks": {"schema": NaN}}', encoding="utf-8")
        self.challenge["test_suite"]["checks"] = [{
            "type": "json_pointer_equals",
            "artifact_path": "result.json",
            "json_pointer": "/checks/schema",
            "expected": None,
        }]
        report = verify_challenge(self.challenge, self.manifest, self.root / "artifacts")
        self.assertEqual(report["status"], "fail")
        self.assertIn("non-standard JSON", report["checks"][0]["error"])

    def test_path_traversal_is_rejected_as_failed_check(self):
        self.challenge["test_suite"]["checks"][0]["artifact_path"] = "../outside.txt"
        report = verify_challenge(self.challenge, self.manifest, self.root / "artifacts")
        self.assertEqual(report["status"], "fail")
        self.assertIn("traversal", report["checks"][0]["error"])

    def test_subject_cannot_challenge_or_verify_own_capability(self):
        self.challenge["verifier_did"] = self.challenge["subject_did"]
        with self.assertRaisesRegex(ValueError, "pairwise distinct"):
            verify_challenge(self.challenge, self.manifest, self.root / "artifacts")

    def test_challenger_and_verifier_must_be_distinct(self):
        self.challenge["verifier_did"] = self.challenge["challenger_did"]
        with self.assertRaisesRegex(ValueError, "pairwise distinct"):
            verify_challenge(self.challenge, self.manifest, self.root / "artifacts")

    def test_only_self_asserted_capabilities_enter_t3(self):
        self.manifest["capabilities"][0]["evidence_level"] = "locally_tested"
        self.challenge["manifest_sha256"] = hashlib.sha256(canonical(self.manifest)).hexdigest()
        with self.assertRaisesRegex(ValueError, "self_asserted"):
            verify_challenge(self.challenge, self.manifest, self.root / "artifacts")

    def test_manifest_tampering_is_rejected(self):
        self.manifest["limits"]["spend"] = 100
        with self.assertRaisesRegex(ValueError, "manifest SHA-256 mismatch"):
            verify_challenge(self.challenge, self.manifest, self.root / "artifacts")

    def test_arbitrary_code_runner_is_rejected(self):
        self.challenge["test_suite"]["runner"] = "shell-command"
        with self.assertRaisesRegex(ValueError, "unsupported test runner"):
            verify_challenge(self.challenge, self.manifest, self.root / "artifacts")

    def test_schemas_define_bounded_non_executable_protocol(self):
        self.assertEqual(CHALLENGE_SCHEMA["properties"]["test_suite"]["properties"]["runner"]["const"],
                         "aionara.safe-json-checks/1")
        self.assertEqual(REPORT_SCHEMA["properties"]["identity_binding"]["const"], "NOT_VERIFIED")
        self.assertEqual(REPORT_SCHEMA["properties"]["status"]["enum"], ["pass", "fail"])


if __name__ == "__main__":
    unittest.main()
