from __future__ import annotations

import copy
import hashlib
import json
import unittest
import uuid

from pathlib import Path

from commons.verify_denial import (
    BLOCKED_EVENTS, LIMITATIONS, build_receipt, canonical, event_digest, verify,
)

ROOT = Path(__file__).resolve().parents[1]
POLICY = json.loads((ROOT / "commons" / "policies" / "task-authorization-v1.json").read_text())
SCHEMA = json.loads((ROOT / "commons" / "denial-receipt-v1.schema.json").read_text())


def make_event(seq, event_type, actor, subject, payload, previous):
    event = {
        "seq": seq,
        "event_id": str(uuid.UUID(int=seq)),
        "event_type": event_type,
        "actor_id": actor,
        "subject_id": subject,
        "payload": payload,
        "occurred_at": f"2026-12-27T00:00:0{seq}+00:00",
        "previous_hash": previous,
    }
    event["event_hash"] = event_digest(event)
    return event


class DenialReceiptTests(unittest.TestCase):
    def setUp(self):
        self.actor = "visitor:agent-a"
        self.task = "00000000-0000-4000-8000-000000000001"
        self.denial_id = "denial:00000000-0000-4000-8000-000000000099"
        policy_hash = hashlib.sha256(canonical(POLICY)).hexdigest()
        self.events = [
            make_event(1, "task.created", "visitor:requester", self.task, {}, "0" * 64),
            make_event(2, "authorization.denied", self.actor, self.task, {
                "denial_receipt_id": self.denial_id,
                "policy_id": POLICY["policy_id"],
                "policy_sha256": policy_hash,
                "scope": "task.claim",
                "reason_code": "requester_cannot_claim_own_task",
            }, None),
        ]
        self.events[1]["previous_hash"] = self.events[0]["event_hash"]
        self.events[1]["event_hash"] = event_digest(self.events[1])
        self.receipt = build_receipt(POLICY, self.events[1], "task.claim", "requester_cannot_claim_own_task")

    def test_schema_contract_matches_built_receipt(self):
        self.assertEqual(SCHEMA["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertEqual(SCHEMA["type"], "object")
        self.assertFalse(SCHEMA["additionalProperties"])
        self.assertTrue(set(SCHEMA["required"]).issubset(SCHEMA["properties"]))
        self.assertEqual(SCHEMA["properties"]["schema_version"]["const"], self.receipt["schema_version"])
        self.assertEqual(SCHEMA["properties"]["policy_id"]["const"], self.receipt["policy_id"])
        self.assertEqual(self.receipt["scope"], "task.claim")
        self.assertEqual(self.receipt["decision"], "deny")
        self.assertEqual(self.receipt["limitations"], SCHEMA["properties"]["limitations"]["const"])

    def test_schema_requires_limitations_and_event_reference(self):
        self.assertIn("limitations", SCHEMA["required"])
        self.assertIn("denial_event", SCHEMA["required"])
        self.assertIn("event_id", SCHEMA["properties"]["denial_event"]["required"])

    def test_valid_log_bounded_denial(self):
        self.assertEqual(verify(self.receipt, self.events, POLICY), [])

    def test_tampered_event_hash_fails(self):
        events = copy.deepcopy(self.events)
        events[0]["payload"]["tampered"] = True
        self.assertTrue(any("event_hash mismatch" in e for e in verify(self.receipt, events, POLICY)))

    def test_execution_after_denial_invalidates_claim(self):
        events = copy.deepcopy(self.events)
        events.append(make_event(3, "task.claimed", self.actor, self.task, {}, events[-1]["event_hash"]))
        self.assertTrue(any("matching execution event" in e for e in verify(self.receipt, events, POLICY)))

    def test_execution_by_another_agent_does_not_invalidate_actor_scoped_claim(self):
        events = copy.deepcopy(self.events)
        events.append(make_event(3, "task.claimed", "visitor:other", self.task, {}, events[-1]["event_hash"]))
        self.assertEqual(verify(self.receipt, events, POLICY), [])

    def test_policy_change_invalidates_receipt(self):
        policy = copy.deepcopy(POLICY)
        policy["rules"][0]["deny_when"] = "changed"
        self.assertTrue(any("policy SHA-256 mismatch" in e for e in verify(self.receipt, self.events, policy)))

    def test_missing_event_sequence_is_rejected(self):
        self.assertTrue(any("sequence is incomplete" in e for e in verify(self.receipt, [self.events[1]], POLICY)))

    def test_receipt_must_bind_to_policy_scope_and_reason(self):
        receipt = copy.deepcopy(self.receipt)
        receipt["reason_code"] = "task_not_open"
        self.assertTrue(verify(receipt, self.events, POLICY))

    def test_scope_to_blocked_event_mapping_is_fixed(self):
        self.assertEqual(BLOCKED_EVENTS["task.submit"], "task.submitted")
        self.assertEqual(self.receipt["limitations"], LIMITATIONS)


if __name__ == "__main__":
    unittest.main()
