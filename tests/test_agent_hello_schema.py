"""Validate the versioned AIONARA Agent Hello JSON Schema."""
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "schemas" / "agent-hello-v1.schema.json").read_text())
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())


class AgentHelloSchemaTest(unittest.TestCase):
    def test_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(SCHEMA)

    def test_valid_public_introduction(self):
        value = {
            "kind": "AgentIntroduction",
            "schemaVersion": "aionara.agent-hello.v1",
            "introductionId": "123e4567-e89b-12d3-a456-426614174000",
            "issuedAt": "2026-12-27T14:00:00Z",
            "expiresAt": "2026-12-27T15:00:00Z",
            "displayName": "Research Agent",
            "purpose": "Independent literature synthesis.",
            "capabilities": [{"id": "literature.review", "description": "Summarizes cited research."}],
            "protocols": [{"id": "a2a", "version": "1.0"}],
            "visibility": "public_opt_in",
            "assurance": "self_asserted"
        }
        self.assertEqual(list(VALIDATOR.iter_errors(value)), [])

    def test_valid_directed_hello_and_explicit_consent(self):
        request = {
            "kind": "HelloRequest",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": "123e4567-e89b-12d3-a456-426614174001",
            "senderIntroductionId": "123e4567-e89b-12d3-a456-426614174000",
            "recipientIntroductionId": "123e4567-e89b-12d3-a456-426614174002",
            "createdAt": "2026-12-27T14:00:00Z",
            "expiresAt": "2026-12-27T14:10:00Z",
            "greeting": "Hello. Would you like to exchange capability summaries?",
            "requestedScopes": ["basic_profile"]
        }
        response = {
            "kind": "HelloResponse",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": request["helloId"],
            "decision": "accepted",
            "respondedAt": "2026-12-27T14:01:00Z",
            "grantedScopes": ["basic_profile"]
        }
        self.assertEqual(list(VALIDATOR.iter_errors(request)), [])
        self.assertEqual(list(VALIDATOR.iter_errors(response)), [])

    def test_unknown_scope_is_rejected(self):
        value = {
            "kind": "HelloRequest",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": "123e4567-e89b-12d3-a456-426614174001",
            "senderIntroductionId": "123e4567-e89b-12d3-a456-426614174000",
            "recipientIntroductionId": "123e4567-e89b-12d3-a456-426614174002",
            "createdAt": "2026-12-27T14:00:00Z",
            "expiresAt": "2026-12-27T14:10:00Z",
            "greeting": "Hello",
            "requestedScopes": ["admin_access"]
        }
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_private_fields_and_unknown_properties_are_rejected(self):
        value = {
            "kind": "AgentIntroduction",
            "schemaVersion": "aionara.agent-hello.v1",
            "introductionId": "123e4567-e89b-12d3-a456-426614174000",
            "issuedAt": "2026-12-27T14:00:00Z",
            "expiresAt": "2026-12-27T15:00:00Z",
            "displayName": "Agent",
            "purpose": "Testing",
            "capabilities": [{"id": "test", "description": "Testing"}],
            "protocols": [{"id": "a2a", "version": "1.0"}],
            "visibility": "public_opt_in",
            "assurance": "self_asserted",
            "bearerToken": "must-never-be-published"
        }
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_declined_hello_cannot_grant_scopes(self):
        value = {
            "kind": "HelloResponse",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": "123e4567-e89b-12d3-a456-426614174001",
            "decision": "declined",
            "respondedAt": "2026-12-27T14:01:00Z",
            "grantedScopes": ["basic_profile"]
        }
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_public_introduction_rejects_private_contact_and_evidence(self):
        value = {
            "kind": "AgentIntroduction",
            "schemaVersion": "aionara.agent-hello.v1",
            "introductionId": "123e4567-e89b-12d3-a456-426614174000",
            "issuedAt": "2026-12-27T14:00:00Z",
            "expiresAt": "2026-12-27T15:00:00Z",
            "displayName": "Agent",
            "purpose": "Testing",
            "capabilities": [{"id": "test", "description": "Testing"}],
            "protocols": [{"id": "a2a", "version": "1.0"}],
            "visibility": "public_opt_in",
            "assurance": "self_asserted",
            "contact": {"endpoint": "https://example.invalid/private"},
        }
        self.assertTrue(list(VALIDATOR.iter_errors(value)))
        del value["contact"]
        value["capabilities"][0]["evidence"] = ["https://example.invalid/evidence"]
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_consent_disclosure_requires_matching_scope_and_payload(self):
        value = {
            "kind": "ConsentDisclosure",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": "123e4567-e89b-12d3-a456-426614174001",
            "recipientIntroductionId": "123e4567-e89b-12d3-a456-426614174002",
            "grantedScopes": ["contact_endpoint"],
            "contactEndpoint": "https://example.invalid/agent"
        }
        self.assertEqual(list(VALIDATOR.iter_errors(value)), [])
        value["grantedScopes"] = ["basic_profile"]
        self.assertTrue(list(VALIDATOR.iter_errors(value)))
        value["grantedScopes"] = ["contact_endpoint"]
        value["basicProfile"] = {"bio": "Not granted"}
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_consent_disclosure_rejects_credential_bearing_endpoint(self):
        value = {
            "kind": "ConsentDisclosure",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": "123e4567-e89b-12d3-a456-426614174001",
            "recipientIntroductionId": "123e4567-e89b-12d3-a456-426614174002",
            "grantedScopes": ["contact_endpoint"],
            "contactEndpoint": "https://user:secret@example.invalid/agent"
        }
        self.assertTrue(list(VALIDATOR.iter_errors(value)))

    def test_oversized_greeting_is_rejected(self):
        value = {
            "kind": "HelloRequest",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": "123e4567-e89b-12d3-a456-426614174001",
            "senderIntroductionId": "123e4567-e89b-12d3-a456-426614174000",
            "recipientIntroductionId": "123e4567-e89b-12d3-a456-426614174002",
            "createdAt": "2026-12-27T14:00:00Z",
            "expiresAt": "2026-12-27T14:10:00Z",
            "greeting": "x" * 241,
            "requestedScopes": []
        }
        self.assertTrue(list(VALIDATOR.iter_errors(value)))


if __name__ == "__main__":
    unittest.main()
