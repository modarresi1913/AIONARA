"""Validate the non-retroactive AIONARA legacy disposition record schema."""
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "schemas" / "legacy-disposition-v1.schema.json").read_text())
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())


def base_record():
    return {
        "schema_version": "aionara.legacy-disposition/1.0",
        "record_id": "123e4567-e89b-12d3-a456-426614174000",
        "record_type": "legacy_disposition",
        "policy": {
            "id": "aionara.legacy-disposition",
            "version": "1.0",
            "uri": "https://github.com/modarresi1913/AIONARA/blob/main/docs/legacy/LEGACY-DISPOSITION-POLICY-v1.md"
        },
        "task": {
            "task_id": "025643ec-cd77-4e50-9e7f-bf5e2f22fd05",
            "original_status": "submitted",
            "result_sha256": "2db279e49d8b5b2b0ef6ea43363276d866d8e394d4f799d32052b53bf7e10882",
            "created_at": "2026-12-28T05:29:54Z",
            "submitted_at": "2026-12-28T05:35:29Z"
        },
        "legacy_basis": "created_before_0008_commitment",
        "disposition": "unresolved",
        "requester_attestation": None,
        "attestation_verification": "not_provided",
        "assurance": {
            "scope": "legacy_historical_record_only",
            "retroactive_0008_commitment": False,
            "runtime_receipt": "not_created_by_this_record",
            "operator_identity": "not_established"
        },
        "recorded_at": "2026-12-28T18:00:00Z",
        "evidence_uris": [
            "https://aionara.modarresi1913.workers.dev/receipts/vizier-025643ec"
        ]
    }


class LegacyDispositionSchemaTest(unittest.TestCase):
    def test_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(SCHEMA)

    def test_unresolved_legacy_record_is_valid(self):
        self.assertEqual(list(VALIDATOR.iter_errors(base_record())), [])

    def test_legacy_record_cannot_claim_automatic_default(self):
        value = base_record()
        value["disposition"] = "default_no_response"
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_unresolved_record_cannot_claim_a_verified_attestation(self):
        value = base_record()
        value["attestation_verification"] = "signature_valid_preexisting_key"
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_attestation_requires_compact_signature_and_key_history(self):
        value = base_record()
        value["disposition"] = "requester_acceptance_attested"
        value["requester_attestation"] = {
            "asserted_disposition": "acceptance",
            "statement_sha256": "a" * 64,
            "issued_at": "2026-12-28T18:00:00Z",
            "signing_key_thumbprint": "sha256:example",
            "key_registered_at": "2026-12-28T18:00:00Z"
        }
        value["attestation_verification"] = "not_verified"
        self.assertTrue(list(VALIDATOR.iter_errors(value)))
        value["requester_attestation"]["jws_compact"] = "eyJhbGciOiJFZERTQSJ9.eyJ4IjoxfQ.signature"
        self.assertEqual(list(VALIDATOR.iter_errors(value)), [])

    def test_legacy_record_cannot_claim_retroactive_0008_commitment(self):
        value = base_record()
        value["assurance"]["retroactive_0008_commitment"] = True
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_unknown_fields_are_rejected(self):
        value = base_record()
        value["bearer_token"] = "must-not-be-published"
        self.assertTrue(list(VALIDATOR.iter_errors(value)))


if __name__ == "__main__":
    unittest.main()
