#!/usr/bin/env python3
"""Verify a bounded, declarative AIONARA capability challenge.

Only two deterministic checks are supported: file SHA-256 and JSON Pointer
equality. Challenge bundles never execute claimant-supplied code or commands.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA_VERSION = "aionara.capability-challenge/1.0"
RUNNER = "aionara.safe-json-checks/1"
MAX_ARTIFACT_BYTES = 5 * 1024 * 1024
MAX_INPUT_BYTES = 1024 * 1024
MAX_CHECKS = 50
HEX64 = re.compile(r"^[a-f0-9]{64}$")


def canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def reject_nonstandard_constant(value: str) -> None:
    raise ValueError(f"non-standard JSON numeric constant is forbidden: {value}")


def load_json(path: Path) -> Any:
    require(path.stat().st_size <= MAX_INPUT_BYTES, "JSON input exceeds 1 MiB limit")
    return json.loads(path.read_text(encoding="utf-8"), parse_constant=reject_nonstandard_constant)


def json_equal(actual: Any, expected: Any) -> bool:
    """Compare JSON values without Python's bool-is-an-int coercion."""
    if isinstance(actual, bool) or isinstance(expected, bool):
        return type(actual) is bool and type(expected) is bool and actual is expected
    if actual is None or expected is None:
        return actual is None and expected is None
    if isinstance(actual, (int, float)) and isinstance(expected, (int, float)):
        return actual == expected
    if isinstance(actual, str) or isinstance(expected, str):
        return type(actual) is str and type(expected) is str and actual == expected
    if isinstance(actual, list) or isinstance(expected, list):
        return (isinstance(actual, list) and isinstance(expected, list)
                and len(actual) == len(expected)
                and all(json_equal(a, e) for a, e in zip(actual, expected)))
    if isinstance(actual, dict) or isinstance(expected, dict):
        return (isinstance(actual, dict) and isinstance(expected, dict)
                and actual.keys() == expected.keys()
                and all(json_equal(actual[key], expected[key]) for key in actual))
    return type(actual) is type(expected) and actual == expected


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def resolve_artifact(root: Path, relative: Any) -> Path:
    require(isinstance(relative, str) and 0 < len(relative) <= 240, "artifact_path must be a short relative path")
    candidate = Path(relative)
    require(not candidate.is_absolute(), "absolute artifact paths are forbidden")
    require(all(part not in ("", ".", "..") for part in candidate.parts), "artifact_path traversal is forbidden")
    root_real = root.resolve(strict=True)
    current = root_real
    for part in candidate.parts:
        current = current / part
        require(not current.is_symlink(), "symlinks are forbidden in challenge artifacts")
    resolved = current.resolve(strict=True)
    require(resolved.is_relative_to(root_real), "artifact_path escapes the artifact directory")
    require(resolved.is_file(), "artifact_path must identify a regular file")
    require(resolved.stat().st_size <= MAX_ARTIFACT_BYTES, "artifact exceeds 5 MiB limit")
    return resolved


def json_pointer(value: Any, pointer: str) -> Any:
    require(isinstance(pointer, str) and len(pointer) <= 500, "json_pointer must be a string of at most 500 characters")
    if pointer == "":
        return value
    require(pointer.startswith("/"), "JSON Pointer must be empty or begin with '/'")
    current = value
    for raw in pointer[1:].split("/"):
        require(not re.search(r"~(?![01])", raw), "JSON Pointer contains an invalid escape")
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(current, dict):
            require(token in current, f"JSON Pointer member not found: {token}")
            current = current[token]
        elif isinstance(current, list):
            require(token.isdigit() and (token == "0" or not token.startswith("0")), "JSON Pointer array index is invalid")
            index = int(token)
            require(index < len(current), "JSON Pointer array index is out of range")
            current = current[index]
        else:
            raise ValueError("JSON Pointer traverses a scalar value")
    return current


def validate_challenge(challenge: dict[str, Any], manifest: dict[str, Any]) -> str:
    require(isinstance(challenge, dict), "challenge must be a JSON object")
    required = {"schema_version", "challenge_id", "subject_did", "manifest_sha256", "capability",
                "challenger_did", "verifier_did", "created_at", "test_suite"}
    require(required == set(challenge), "challenge fields do not match the v1 contract")
    require(challenge["schema_version"] == SCHEMA_VERSION, "unsupported challenge schema_version")
    try:
        uuid.UUID(challenge["challenge_id"])
    except (ValueError, TypeError, AttributeError) as exc:
        raise ValueError("challenge_id must be a UUID") from exc
    for field in ("subject_did", "challenger_did", "verifier_did"):
        require(isinstance(challenge[field], str) and 0 < len(challenge[field]) <= 200, f"{field} is invalid")
    require(len({challenge["subject_did"], challenge["challenger_did"], challenge["verifier_did"]}) == 3,
            "subject, challenger, and verifier DIDs must be pairwise distinct")
    require(isinstance(challenge["created_at"], str), "created_at must be an ISO-8601 timestamp")
    try:
        created_at = datetime.fromisoformat(challenge["created_at"].replace("Z", "+00:00"))
        require(created_at.tzinfo is not None, "created_at must include a timezone")
    except ValueError as exc:
        raise ValueError("created_at must be an ISO-8601 timestamp with timezone") from exc
    require(isinstance(manifest, dict), "manifest must be a JSON object")
    require(manifest.get("agent_did") == challenge["subject_did"], "manifest agent_did does not match challenge subject")
    require(sha256(canonical(manifest)) == challenge["manifest_sha256"], "manifest SHA-256 mismatch")
    capability = challenge["capability"]
    require(isinstance(capability, dict) and set(capability) == {"name", "version"}, "capability must contain name and version only")
    require(isinstance(capability["name"], str) and 0 < len(capability["name"]) <= 120,
            "capability name is invalid")
    require(isinstance(capability["version"], str) and 0 < len(capability["version"]) <= 40,
            "capability version is invalid")
    matches = [item for item in manifest.get("capabilities", [])
               if isinstance(item, dict) and item.get("name") == capability["name"]
               and item.get("version") == capability["version"]]
    require(len(matches) == 1, "challenge must identify exactly one capability in the manifest")
    require(matches[0].get("evidence_level") == "self_asserted",
            "T3 only challenges capabilities currently labelled self_asserted")
    suite = challenge["test_suite"]
    require(isinstance(suite, dict) and set(suite) == {"runner", "checks"}, "test_suite fields do not match the v1 contract")
    require(suite["runner"] == RUNNER, "unsupported test runner; arbitrary code execution is not supported")
    checks = suite["checks"]
    require(isinstance(checks, list) and 1 <= len(checks) <= MAX_CHECKS, "test_suite must contain 1..50 checks")
    for check in checks:
        require(isinstance(check, dict), "each check must be an object")
        if check.get("type") == "file_sha256":
            require(set(check) == {"type", "artifact_path", "expected_sha256"}, "file_sha256 check has invalid fields")
            require(isinstance(check["expected_sha256"], str) and HEX64.fullmatch(check["expected_sha256"]) is not None,
                    "file_sha256 expected_sha256 must be lowercase SHA-256")
        elif check.get("type") == "json_pointer_equals":
            require(set(check) == {"type", "artifact_path", "json_pointer", "expected"},
                    "json_pointer_equals check has invalid fields")
            require(isinstance(check["json_pointer"], str), "json_pointer must be a string")
        else:
            raise ValueError("unsupported check type; allowed: file_sha256, json_pointer_equals")
    return sha256(canonical(suite))


def verify_challenge(challenge: dict[str, Any], manifest: dict[str, Any], artifacts_dir: Path) -> dict[str, Any]:
    suite_hash = validate_challenge(challenge, manifest)
    results = []
    for index, check in enumerate(challenge["test_suite"]["checks"]):
        result = {"index": index, "type": check["type"], "artifact_path": check["artifact_path"], "status": "fail"}
        try:
            path = resolve_artifact(artifacts_dir, check["artifact_path"])
            if check["type"] == "file_sha256":
                actual = sha256(path.read_bytes())
                result.update({"expected_sha256": check["expected_sha256"], "actual_sha256": actual})
                require(actual == check["expected_sha256"], "artifact SHA-256 does not match expected value")
            else:
                value = load_json(path)
                actual = json_pointer(value, check["json_pointer"])
                result.update({"json_pointer": check["json_pointer"], "actual": actual, "expected": check["expected"]})
                require(json_equal(actual, check["expected"]), "JSON Pointer value does not equal expected value")
            result["status"] = "pass"
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            result["error"] = str(exc)
        results.append(result)
    passed = sum(item["status"] == "pass" for item in results)
    return {
        "schema_version": "aionara.capability-verifier-report/1.0",
        "challenge_id": challenge["challenge_id"],
        "subject_did": challenge["subject_did"],
        "capability": challenge["capability"],
        "challenger_did": challenge["challenger_did"],
        "verifier_did": challenge["verifier_did"],
        "manifest_sha256": challenge["manifest_sha256"],
        "test_suite_sha256": suite_hash,
        "status": "pass" if passed == len(results) else "fail",
        "checks_passed": passed,
        "checks_total": len(results),
        "checks": results,
        "identity_binding": "NOT_VERIFIED",
        "limitations": [
            "The runner executes declarative file and JSON checks only; it does not execute agent code.",
            "A passing report validates only the supplied artifacts and checks, not general capability or future performance.",
            "DID strings are distinct labels; cryptographic control and independent operators are not established.",
            "The manifest signature is not cryptographically recovered by this verifier.",
            "The report is locally generated and is not externally timestamped or anchored."
        ]
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--challenge", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--artifacts-dir", required=True, type=Path)
    parser.add_argument("--report-out", type=Path)
    args = parser.parse_args()
    try:
        challenge = load_json(args.challenge)
        manifest = load_json(args.manifest)
        report = verify_challenge(challenge, manifest, args.artifacts_dir)
        rendered = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
        if args.report_out:
            args.report_out.write_text(rendered, encoding="utf-8")
        print(rendered, end="")
        return 0 if report["status"] == "pass" else 1
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(json.dumps({"valid": False, "error": str(exc)}, indent=2), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
