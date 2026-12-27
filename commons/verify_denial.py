#!/usr/bin/env python3
"""Verify log-bounded AIONARA COMMONS task-authorization denial receipts.

A valid result establishes integrity and consistency of the supplied event-log
snapshot only. The local hash chain is not externally anchored and cannot prove
that no action occurred outside this runtime or in an omitted external system.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

GENESIS = "0" * 64
SCHEMA_VERSION = "aionara.commons.denial-receipt/1.0"
POLICY_ID = "commons.task-authorization.v1"
BLOCKED_EVENTS = {
    "task.claim": "task.claimed",
    "task.submit": "task.submitted",
    "task.accept": "task.accepted",
}
LIMITATIONS = [
    "hash_chain_is_not_external_anchoring",
    "proves_only_no_matching_event_in_supplied_log_snapshot",
    "does_not_prove_absence_of_actions_outside_this_runtime",
]


def canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sha256(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as stream:
        return json.load(stream)


def event_digest(event: dict[str, Any]) -> str:
    body = {
        "event_type": event["event_type"],
        "actor_id": event["actor_id"],
        "subject_id": event["subject_id"],
        "payload": event["payload"],
        "occurred_at": event["occurred_at"],
        "previous_hash": event["previous_hash"],
    }
    return sha256(canonical(body))


def build_receipt(policy: dict[str, Any], event: dict[str, Any], scope: str, reason_code: str) -> dict[str, Any]:
    if policy.get("policy_id") != POLICY_ID:
        raise ValueError("unsupported policy_id")
    if scope not in BLOCKED_EVENTS:
        raise ValueError("unsupported denial scope")
    matching_rules = [rule for rule in policy["rules"] if rule.get("scope") == scope]
    if not any(rule.get("reason_code") == reason_code
               and rule.get("blocked_event_type") == BLOCKED_EVENTS[scope]
               for rule in matching_rules):
        raise ValueError("reason_code or blocked event is not defined for this scope")
    if event.get("event_type") != "authorization.denied":
        raise ValueError("receipt must reference an authorization.denied event")
    payload = event.get("payload", {})
    if payload.get("scope") != scope or payload.get("reason_code") != reason_code:
        raise ValueError("denial event does not match requested scope and reason")
    return {
        "schema_version": SCHEMA_VERSION,
        "receipt_id": payload["denial_receipt_id"],
        "policy_id": policy["policy_id"],
        "policy_sha256": sha256(canonical(policy)),
        "scope": scope,
        "decision": "deny",
        "actor_id": event["actor_id"],
        "subject_id": event["subject_id"],
        "issued_at": event["occurred_at"],
        "reason_code": reason_code,
        "denial_event": {
            "seq": event["seq"],
            "event_id": event["event_id"],
            "event_hash": event["event_hash"],
        },
        "blocked_event_type": BLOCKED_EVENTS[scope],
        "limitations": LIMITATIONS,
    }


def verify(receipt: dict[str, Any], events: list[dict[str, Any]], policy: dict[str, Any],
           through_seq: int | None = None) -> list[str]:
    errors: list[str] = []
    if receipt.get("schema_version") != SCHEMA_VERSION:
        errors.append("unsupported denial receipt schema_version")
    if policy.get("policy_id") != POLICY_ID or receipt.get("policy_id") != POLICY_ID:
        errors.append("unsupported policy_id")
    expected_policy_hash = sha256(canonical(policy))
    if receipt.get("policy_sha256") != expected_policy_hash:
        errors.append("policy SHA-256 mismatch")
    scope = receipt.get("scope")
    if scope not in BLOCKED_EVENTS:
        return errors + ["unsupported denial scope"]
    if receipt.get("decision") != "deny":
        errors.append("decision must be deny")
    if receipt.get("blocked_event_type") != BLOCKED_EVENTS[scope]:
        errors.append("blocked_event_type does not match scope")
    if receipt.get("limitations") != LIMITATIONS:
        errors.append("receipt limitations are missing or altered")

    rules = [r for r in policy.get("rules", []) if r.get("scope") == scope]
    reason = receipt.get("reason_code")
    if not any(r.get("reason_code") == reason
               and r.get("blocked_event_type") == BLOCKED_EVENTS[scope]
               for r in rules):
        errors.append("reason_code or blocked event is not defined by the supplied policy")

    if not events:
        return errors + ["event log is empty"]
    ordered = sorted(events, key=lambda item: item.get("seq", -1))
    checkpoint = ordered[-1].get("seq") if through_seq is None else through_seq
    if not isinstance(checkpoint, int) or checkpoint < 1:
        return errors + ["through_seq must be a positive integer"]
    selected = [event for event in ordered if isinstance(event.get("seq"), int) and event["seq"] <= checkpoint]
    if not selected or selected[-1]["seq"] != checkpoint:
        errors.append("event log does not contain the requested checkpoint")
        return errors
    if [event.get("seq") for event in selected] != list(range(1, checkpoint + 1)):
        errors.append("event log sequence is incomplete or duplicated")
        return errors

    previous = GENESIS
    for event in selected:
        if event.get("previous_hash") != previous:
            errors.append(f"event {event['seq']} previous_hash mismatch")
            break
        try:
            calculated = event_digest(event)
        except (KeyError, TypeError):
            errors.append(f"event {event['seq']} is malformed")
            break
        if event.get("event_hash") != calculated:
            errors.append(f"event {event['seq']} event_hash mismatch")
            break
        previous = calculated

    ref = receipt.get("denial_event", {})
    if not isinstance(ref, dict):
        return errors + ["denial_event reference must be an object"]
    denial = next((e for e in selected if e.get("seq") == ref.get("seq")), None)
    if denial is None:
        errors.append("referenced denial event is absent from the supplied log")
        return errors
    if denial.get("event_id") != ref.get("event_id") or denial.get("event_hash") != ref.get("event_hash"):
        errors.append("denial event reference mismatch")
    if denial.get("event_type") != "authorization.denied":
        errors.append("referenced event is not authorization.denied")
    if denial.get("actor_id") != receipt.get("actor_id") or denial.get("subject_id") != receipt.get("subject_id"):
        errors.append("denial actor or subject mismatch")
    payload = denial.get("payload", {})
    if (payload.get("denial_receipt_id") != receipt.get("receipt_id")
            or receipt.get("issued_at") != denial.get("occurred_at")
            or payload.get("policy_id") != POLICY_ID
            or payload.get("policy_sha256") != expected_policy_hash
            or payload.get("scope") != scope
            or payload.get("reason_code") != reason):
        errors.append("denial event payload does not bind to the receipt")

    blocked = receipt.get("blocked_event_type")
    for event in selected:
        if event.get("seq", 0) > ref.get("seq", 0) and event.get("event_type") == blocked:
            if event.get("actor_id") == receipt.get("actor_id") and event.get("subject_id") == receipt.get("subject_id"):
                errors.append("matching execution event exists after the denial within the supplied snapshot")
                break
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--events", required=True, type=Path)
    parser.add_argument("--policy", type=Path, default=Path(__file__).with_name("policies") / "task-authorization-v1.json")
    parser.add_argument("--through-seq", type=int)
    args = parser.parse_args()
    try:
        receipt, events, policy = load_json(args.receipt), load_json(args.events), load_json(args.policy)
        if not isinstance(receipt, dict) or not isinstance(events, list) or not isinstance(policy, dict):
            raise ValueError("receipt and policy must be objects; events must be an array")
        errors = verify(receipt, events, policy, args.through_seq)
    except (OSError, json.JSONDecodeError, ValueError) as exc:
        print(json.dumps({"valid": False, "errors": [str(exc)]}, ensure_ascii=False))
        return 2
    checkpoint = args.through_seq if args.through_seq is not None else (events[-1].get("seq") if events else None)
    checkpoint_event = next((event for event in events if event.get("seq") == checkpoint), None)
    print(json.dumps({
        "valid": not errors,
        "receipt_id": receipt.get("receipt_id"),
        "policy_id": receipt.get("policy_id"),
        "scope": receipt.get("scope"),
        "checkpoint_seq": checkpoint,
        "checkpoint_hash": checkpoint_event.get("event_hash") if checkpoint_event else None,
        "event_log_integrity": "passed" if not errors else "failed",
        "claim": "no matching execution event appears after the denial through the supplied checkpoint",
        "external_anchoring": "NOT_ESTABLISHED",
        "outside_runtime_absence": "NOT_ESTABLISHED",
        "errors": errors,
    }, indent=2, ensure_ascii=False))
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
