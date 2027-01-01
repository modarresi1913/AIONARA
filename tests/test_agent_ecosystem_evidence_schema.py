import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
SCHEMA_PATH = ROOT / "schemas" / "agent-ecosystem-evidence-v1.schema.json"
FORMAT_CHECKER = FormatChecker()


def base_record(level="E1"):
    return {
        "schema_version": "aionara.agent-ecosystem-evidence/1.0",
        "record_id": "AEI-TEST-001",
        "subject": {
            "name": "Example Agent Service",
            "type": "agent_endpoint",
            "canonical_uri": "https://agents.example.org/"
        },
        "claim": "The service publicly declares support for A2A.",
        "evidence_level": level,
        "sources": [{
            "uri": "https://agents.example.org/docs",
            "source_type": "first_party_documentation",
            "publisher": "Example",
            "observed_at": "2026-12-31T12:00:00Z"
        }],
        "observed_at": "2026-12-31T12:00:00Z",
        "independence_status": "unknown",
        "visibility": "aggregate_only",
        "limitations": ["A public declaration does not prove endpoint reachability."]
    }


class AgentEcosystemEvidenceSchemaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(cls.schema)
        cls.validator = Draft202012Validator(cls.schema, format_checker=FORMAT_CHECKER)

    def errors(self, record):
        return list(self.validator.iter_errors(record))

    def test_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(self.schema)

    def test_minimal_e1_declaration_record_is_valid(self):
        self.assertEqual(self.errors(base_record()), [])

    def test_e3_requires_protocol_and_bounded_test_details(self):
        record = base_record("E3")
        self.assertTrue(self.errors(record))
        record["protocol"] = {"name": "a2a", "version": "1.0"}
        record["test"] = {
            "method": "GetTask",
            "response_classification": "TaskNotFound -32001",
            "scope": "One bounded request using a random nonexistent task identifier.",
            "reproducible": True
        }
        self.assertEqual(self.errors(record), [])

    def test_e4_requires_semantic_check(self):
        record = base_record("E4")
        record.update({
            "protocol": {"name": "a2a", "version": "1.0"},
            "test": {"method": "message/send", "response_classification": "response received", "scope": "Harmless test task."}
        })
        self.assertTrue(self.errors(record))
        record["semantic_check"] = {"test_case": "Compare declared output schema with observed output.", "outcome": "inconclusive"}
        self.assertEqual(self.errors(record), [])

    def test_e5_requires_consent_authorization_and_operational_scope(self):
        record = base_record("E5")
        record.update({
            "protocol": {"name": "a2a", "version": "1.0"},
            "test": {"method": "task lifecycle", "response_classification": "completed", "scope": "Scoped pilot task."},
            "semantic_check": {"test_case": "Output conforms to agreed acceptance criteria.", "outcome": "pass"}
        })
        self.assertTrue(self.errors(record))
        record["operational_test"] = {
            "operator_consent": True,
            "authorization_checked": True,
            "side_effects": "none",
            "independent_review": False,
            "task_scope": "No external side effects."
        }
        self.assertEqual(self.errors(record), [])

    def test_e6_requires_corroborated_independent_pilot(self):
        record = base_record("E6")
        record.update({
            "protocol": {"name": "a2a", "version": "1.0"},
            "test": {"method": "task lifecycle", "response_classification": "completed", "scope": "Scoped pilot task."},
            "semantic_check": {"test_case": "Output conforms to agreed acceptance criteria.", "outcome": "pass"},
            "operational_test": {
                "operator_consent": True,
                "authorization_checked": True,
                "side_effects": "none",
                "independent_review": True
            },
            "independence_status": "independently_verified",
            "independent_pilot": {
                "separate_operators_corroborated": True,
                "consent_recorded": True,
                "evidence_reviewed": True
            }
        })
        self.assertEqual(self.errors(record), [])

    def test_e6_cannot_be_claimed_from_distinct_accounts_alone(self):
        record = base_record("E6")
        record.update({
            "protocol": {"name": "a2a", "version": "1.0"},
            "test": {"method": "task lifecycle", "response_classification": "completed", "scope": "Scoped pilot task."},
            "semantic_check": {"test_case": "Output conforms.", "outcome": "pass"},
            "operational_test": {
                "operator_consent": True,
                "authorization_checked": True,
                "side_effects": "none",
                "independent_review": True
            },
            "independence_status": "self_asserted",
            "independent_pilot": {
                "separate_operators_corroborated": False,
                "consent_recorded": True,
                "evidence_reviewed": True
            }
        })
        self.assertTrue(self.errors(record))

    def test_unknown_fields_and_raw_payloads_are_rejected(self):
        record = base_record()
        record["raw_payload"] = "{secret-bearing response body}"
        self.assertTrue(self.errors(record))
        record.pop("raw_payload")
        record["access_token"] = "never-store-this"
        self.assertTrue(self.errors(record))

    def test_invalid_uri_and_missing_limitations_are_rejected(self):
        invalid_uri_record = base_record()
        invalid_uri_record["subject"]["canonical_uri"] = "https://example.org/has space"
        self.assertTrue(
            self.errors(invalid_uri_record),
            "A URI containing an unescaped space must be rejected."
        )

        missing_limitations_record = base_record()
        missing_limitations_record["limitations"] = []
        self.assertTrue(
            self.errors(missing_limitations_record),
            "An evidence record must state at least one limitation."
        )


if __name__ == "__main__":
    unittest.main()
