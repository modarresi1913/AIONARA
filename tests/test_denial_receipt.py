from __future__ import annotations

import copy
import hashlib
import json
import unittest
import uuid

from jsonschema import Draft202012Validator, FormatChecker
from pathlib import Path

from commons.verify_denial import (
    BLOCKED_EVENTS, LIMITATIONS, build_receipt, canonical, event_digest, verify,
)

ROOT = Path(__file__).resolve().parents[1]
POLICY = json.loads((ROOT / "commons" / "policies" / "task-authorization-v1.json").read_text())
SCHEMA = json.loads((ROOT / "commons" / "denial-receipt-v1.schema.json").read_text())
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())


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

    def test_schema_is_valid_and_accepts_a_built_receipt(self):
        Draft202012Validator.check_schema(SCHEMA)
        self.assertEqual(list(VALIDATOR.iter_errors(self.receipt)), [])

    def test_schema_rejects_receipt_without_limitations(self):
        receipt = copy.deepcopy(self.receipt)
        del receipt["limitations"]
        self.assertTrue(list(VALIDATOR.iter_errors(receipt)))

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
