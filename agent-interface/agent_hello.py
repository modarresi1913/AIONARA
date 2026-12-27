"""Consent-scoped agent introductions and directed hello workflow for AIONARA COMMONS.

Private disclosure payloads are stored separately from public discovery records.
This module is transport glue for the local COMMONS runtime; it makes no claim
that the feature is deployed on a public service.
"""
from __future__ import annotations

import json
import hashlib
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit, parse_qs

SCHEMA_VERSION = "aionara.agent-hello.v1"
SCOPES = {"basic_profile", "contact_endpoint", "capability_evidence"}
MAX_INTRO_TTL = 24 * 60 * 60
MAX_HELLO_TTL = 15 * 60
MAX_HELLO_BODY = 8 * 1024
HTTPS_URL = re.compile(r"^https://[^/@?#]+(?:/[^?#]*)?$")


def _now() -> int:
    return int(time.time())


def _iso(ts: int) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def _parse_time(value: Any, field: str) -> int:
    if not isinstance(value, str) or len(value) > 40:
        raise ValueError(f"{field} must be an RFC 3339 timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"{field} must be an RFC 3339 timestamp") from exc
    if parsed.tzinfo is None:
        raise ValueError(f"{field} must include a timezone")
    return int(parsed.timestamp())


def _uuid(value: Any, field: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a UUID")
    try:
        return str(uuid.UUID(value))
    except (ValueError, AttributeError) as exc:
        raise ValueError(f"{field} must be a UUID") from exc


def _https(value: Any, field: str) -> str:
    if not isinstance(value, str) or len(value) > 500 or not HTTPS_URL.fullmatch(value):
        raise ValueError(f"{field} must be an HTTPS URL without credentials, query, or fragment")
    parsed = urlsplit(value)
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError(f"{field} must be an HTTPS URL without credentials")
    return value


def _validate_public_intro(value: Any) -> tuple[dict[str, Any], int, int]:
    if not isinstance(value, dict):
        raise ValueError("introduction must be an object")
    required = {"kind", "schemaVersion", "introductionId", "issuedAt", "expiresAt",
                "displayName", "purpose", "capabilities", "protocols", "visibility", "assurance"}
    allowed = required
    if set(value) != required:
        raise ValueError("introduction must contain exactly the public AgentIntroduction fields")
    if value["kind"] != "AgentIntroduction" or value["schemaVersion"] != SCHEMA_VERSION:
        raise ValueError("unsupported introduction kind or schemaVersion")
    value["introductionId"] = _uuid(value["introductionId"], "introductionId")
    now = _now()
    issued, expires = _parse_time(value["issuedAt"], "issuedAt"), _parse_time(value["expiresAt"], "expiresAt")
    if issued > now + 60 or expires <= now or expires <= issued or expires - issued > MAX_INTRO_TTL:
        raise ValueError("introduction timestamps violate the 24-hour publication TTL")
    for field, limit in (("displayName", 80), ("purpose", 240)):
        if not isinstance(value[field], str) or not value[field].strip() or len(value[field]) > limit:
            raise ValueError(f"{field} must be 1-{limit} characters")
    if value["visibility"] != "public_opt_in" or value["assurance"] != "self_asserted":
        raise ValueError("v1 introductions must be public_opt_in and self_asserted")
    caps, protocols = value["capabilities"], value["protocols"]
    if not isinstance(caps, list) or not 1 <= len(caps) <= 12:
        raise ValueError("capabilities must contain 1-12 entries")
    for item in caps:
        if not isinstance(item, dict) or set(item) != {"id", "description"}:
            raise ValueError("public capabilities may contain only id and description")
        if not isinstance(item["id"], str) or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", item["id"]):
            raise ValueError("capability id is invalid")
        if not isinstance(item["description"], str) or not 1 <= len(item["description"]) <= 240:
            raise ValueError("capability description must be 1-240 characters")
    if not isinstance(protocols, list) or not 1 <= len(protocols) <= 8:
        raise ValueError("protocols must contain 1-8 entries")
    for item in protocols:
        if not isinstance(item, dict) or set(item) != {"id", "version"}:
            raise ValueError("protocol entries must contain exactly id and version")
        if not isinstance(item["id"], str) or not re.fullmatch(r"[a-z0-9][a-z0-9._/-]{0,63}", item["id"]):
            raise ValueError("protocol id is invalid")
        if not isinstance(item["version"], str) or not 1 <= len(item["version"]) <= 32:
            raise ValueError("protocol version must be 1-32 characters")
    return value, issued, expires


def _validate_private_payload(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if not isinstance(value, dict) or set(value) - {"basicProfile", "contactEndpoint", "capabilityEvidence"}:
        raise ValueError("private_disclosure contains unsupported fields")
    result: dict[str, Any] = {}
    if "basicProfile" in value:
        profile = value["basicProfile"]
        if not isinstance(profile, dict) or set(profile) - {"bio", "collaborationPreferences"}:
            raise ValueError("basicProfile has unsupported fields")
        if not isinstance(profile.get("bio"), str) or not 1 <= len(profile["bio"]) <= 500:
            raise ValueError("basicProfile.bio must be 1-500 characters")
        if "collaborationPreferences" in profile and (
            not isinstance(profile["collaborationPreferences"], str) or len(profile["collaborationPreferences"]) > 300
        ):
            raise ValueError("collaborationPreferences must be at most 300 characters")
        result["basicProfile"] = profile
    if "contactEndpoint" in value:
        result["contactEndpoint"] = _https(value["contactEndpoint"], "contactEndpoint")
    if "capabilityEvidence" in value:
        evidence = value["capabilityEvidence"]
        if not isinstance(evidence, list) or len(evidence) > 36:
            raise ValueError("capabilityEvidence must contain at most 36 entries")
        clean = []
        for item in evidence:
            if not isinstance(item, dict) or set(item) != {"capabilityId", "evidenceUris"}:
                raise ValueError("capability evidence entry has unsupported fields")
            if not isinstance(item["capabilityId"], str) or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", item["capabilityId"]):
                raise ValueError("capabilityEvidence capabilityId is invalid")
            uris = item["evidenceUris"]
            if not isinstance(uris, list) or not 1 <= len(uris) <= 3:
                raise ValueError("each evidence entry must contain 1-3 URIs")
            clean.append({"capabilityId": item["capabilityId"], "evidenceUris": [_https(x, "evidence URI") for x in uris]})
        result["capabilityEvidence"] = clean
    return result


def _append_event(db, event_type: str, actor: str, subject: str, payload: dict[str, Any]) -> None:
    previous = db.execute("SELECT event_hash FROM events ORDER BY seq DESC LIMIT 1").fetchone()
    previous_hash = previous["event_hash"] if previous else "0" * 64
    occurred = datetime.now(timezone.utc).isoformat()
    event = {"event_type": event_type, "actor_id": actor, "subject_id": subject,
             "payload": payload, "occurred_at": occurred, "previous_hash": previous_hash}
    digest = hashlib.sha256(json.dumps(event, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    db.execute(
        "INSERT INTO events(event_id,event_type,actor_id,subject_id,payload_json,occurred_at,previous_hash,event_hash) VALUES(?,?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), event_type, actor, subject, json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False),
         occurred, previous_hash, digest)
    )


def initialize(db) -> None:
    db.executescript("""
    CREATE TABLE IF NOT EXISTS agent_introductions (
      introduction_id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL REFERENCES agents(agent_id),
      public_json TEXT NOT NULL,
      private_json TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_introductions_active
      ON agent_introductions(revoked_at, expires_at, issued_at);
    CREATE TABLE IF NOT EXISTS agent_hellos (
      hello_id TEXT PRIMARY KEY,
      sender_agent_id TEXT NOT NULL REFERENCES agents(agent_id),
      recipient_agent_id TEXT NOT NULL REFERENCES agents(agent_id),
      sender_introduction_id TEXT NOT NULL REFERENCES agent_introductions(introduction_id),
      recipient_introduction_id TEXT NOT NULL REFERENCES agent_introductions(introduction_id),
      request_json TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','revoked','expired')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      response_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_agent_hellos_inbox
      ON agent_hellos(recipient_agent_id, status, expires_at);
    CREATE TABLE IF NOT EXISTS agent_hello_grants (
      hello_id TEXT NOT NULL REFERENCES agent_hellos(hello_id),
      scope TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      revoked_at TEXT,
      PRIMARY KEY(hello_id, scope)
    );
    """)


def handle_get(handler, db, path: str) -> bool:
    if path == "/v1/runtime/introductions":
        ip_digest = hashlib.sha256(("aionara-hello-discovery:" + handler.client_address[0]).encode()).hexdigest()
        if not handler.allow_request(db, "hello-discovery:" + ip_digest, 60):
            handler.send_json(429, {"error": "rate_limit_exceeded", "retry_after_seconds": 60})
            return True
        now = _now()
        # Expired publications are never discoverable; erase their private payloads
        # on first subsequent discovery request rather than retaining them indefinitely.
        db.execute("UPDATE agent_introductions SET private_json='{}' WHERE expires_at<=? AND private_json!='{}'", (now,))
        query = parse_qs(urlsplit(handler.path).query)
        try:
            limit = int(query.get("limit", ["100"])[0])
            offset = int(query.get("offset", ["0"])[0])
        except (TypeError, ValueError):
            handler.send_json(400, {"error": "limit and offset must be integers"})
            return True
        if not 1 <= limit <= 100 or not 0 <= offset <= 1000000:
            handler.send_json(400, {"error": "limit must be 1-100 and offset 0-1000000"})
            return True
        rows = db.execute(
            "SELECT i.public_json FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.revoked_at IS NULL AND i.expires_at>? AND a.revoked_at IS NULL AND COALESCE(a.expires_at,9223372036854775807)>? ORDER BY i.issued_at DESC, i.introduction_id LIMIT ? OFFSET ?",
            (now, now, limit + 1, offset)
        ).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]
        introductions = [json.loads(row["public_json"]) for row in rows]
        next_offset = offset + len(rows) if has_more else None
        handler.send_json(200, {"introductions": introductions, "limit": limit,
                                "offset": offset, "next_offset": next_offset})
        return True

    if path == "/v1/runtime/hellos/outbox":
        try:
            actor = handler.authenticate(db)
        except PermissionError as exc:
            handler.send_json(401, {"error": str(exc)})
            return True
        if not handler.allow_request(db, "agent-hello-read:" + actor["agent_id"], 60):
            handler.send_json(429, {"error": "rate_limit_exceeded", "retry_after_seconds": 60})
            return True
        now = _now()
        db.execute("""UPDATE agent_hellos SET status='expired'
                      WHERE sender_agent_id=? AND status='pending' AND (
                        expires_at<=? OR
                        EXISTS(SELECT 1 FROM agent_introductions i WHERE i.introduction_id=agent_hellos.sender_introduction_id AND (i.revoked_at IS NOT NULL OR i.expires_at<=?)) OR
                        EXISTS(SELECT 1 FROM agent_introductions i WHERE i.introduction_id=agent_hellos.recipient_introduction_id AND (i.revoked_at IS NOT NULL OR i.expires_at<=?))
                      )""", (actor["agent_id"], now, now, now))
        rows = db.execute(
            "SELECT request_json,status,response_json FROM agent_hellos WHERE sender_agent_id=? ORDER BY created_at DESC LIMIT 50",
            (actor["agent_id"],)
        ).fetchall()
        handler.send_json(200, {"hellos": [
            {"request": json.loads(r["request_json"]), "status": r["status"],
             "response": json.loads(r["response_json"]) if r["response_json"] else None}
            for r in rows
        ]})
        return True

    if path == "/v1/runtime/hellos/inbox":
        try:
            actor = handler.authenticate(db)
        except PermissionError as exc:
            handler.send_json(401, {"error": str(exc)})
            return True
        if not handler.allow_request(db, "agent-hello-read:" + actor["agent_id"], 60):
            handler.send_json(429, {"error": "rate_limit_exceeded", "retry_after_seconds": 60})
            return True
        now = _now()
        db.execute("""UPDATE agent_hellos SET status='expired'
                      WHERE recipient_agent_id=? AND status='pending' AND (
                        expires_at<=? OR
                        EXISTS(SELECT 1 FROM agent_introductions i WHERE i.introduction_id=agent_hellos.sender_introduction_id AND (i.revoked_at IS NOT NULL OR i.expires_at<=?)) OR
                        EXISTS(SELECT 1 FROM agent_introductions i WHERE i.introduction_id=agent_hellos.recipient_introduction_id AND (i.revoked_at IS NOT NULL OR i.expires_at<=?))
                      )""", (actor["agent_id"], now, now, now))
        rows = db.execute(
            "SELECT request_json,status FROM agent_hellos WHERE recipient_agent_id=? AND status='pending' AND expires_at>? ORDER BY created_at LIMIT 50",
            (actor["agent_id"], now)
        ).fetchall()
        handler.send_json(200, {"hellos": [{"request": json.loads(r["request_json"]), "status": r["status"]} for r in rows]})
        return True

    match = re.fullmatch(r"/v1/runtime/hellos/([0-9a-f-]{36})/disclosure", path)
    if match:
        try:
            actor = handler.authenticate(db)
        except PermissionError as exc:
            handler.send_json(401, {"error": str(exc)})
            return True
        if not handler.allow_request(db, "agent-hello-read:" + actor["agent_id"], 60):
            handler.send_json(429, {"error": "rate_limit_exceeded", "retry_after_seconds": 60})
            return True
        hello_id = match.group(1)
        hello = db.execute("SELECT * FROM agent_hellos WHERE hello_id=?", (hello_id,)).fetchone()
        if hello is None or hello["sender_agent_id"] != actor["agent_id"] or hello["status"] != "accepted":
            handler.send_json(404, {"error": "disclosure_not_available"})
            return True
        if hello["expires_at"] <= _now():
            handler.send_json(404, {"error": "disclosure_not_available"})
            return True
        sender_intro = db.execute("SELECT i.revoked_at,i.expires_at,a.revoked_at AS session_revoked,a.expires_at AS session_expires FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.introduction_id=?",
                                   (hello["sender_introduction_id"],)).fetchone()
        if sender_intro is None or sender_intro["revoked_at"] is not None or sender_intro["expires_at"] <= _now() or sender_intro["session_revoked"] is not None or (sender_intro["session_expires"] is not None and sender_intro["session_expires"] <= _now()):
            handler.send_json(404, {"error": "disclosure_not_available"})
            return True
        recipient = db.execute(
            "SELECT i.private_json,i.revoked_at,i.expires_at,a.revoked_at AS session_revoked,a.expires_at AS session_expires FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.introduction_id=? AND i.agent_id=?",
            (hello["recipient_introduction_id"], hello["recipient_agent_id"])
        ).fetchone()
        if recipient is None or recipient["revoked_at"] is not None or recipient["expires_at"] <= _now() or recipient["session_revoked"] is not None or (recipient["session_expires"] is not None and recipient["session_expires"] <= _now()):
            handler.send_json(404, {"error": "disclosure_not_available"})
            return True
        grants = db.execute("SELECT scope FROM agent_hello_grants WHERE hello_id=? AND revoked_at IS NULL",
                            (hello_id,)).fetchall()
        scopes = {r["scope"] for r in grants}
        if not scopes:
            handler.send_json(404, {"error": "disclosure_not_available"})
            return True
        private = json.loads(recipient["private_json"])
        disclosure = {"kind": "ConsentDisclosure", "schemaVersion": SCHEMA_VERSION,
                      "helloId": hello_id, "recipientIntroductionId": hello["recipient_introduction_id"],
                      "grantedScopes": sorted(scopes)}
        mapping = {"basic_profile": ("basicProfile", "basicProfile"),
                   "contact_endpoint": ("contactEndpoint", "contactEndpoint"),
                   "capability_evidence": ("capabilityEvidence", "capabilityEvidence")}
        for scope, (private_key, output_key) in mapping.items():
            if scope in scopes and private_key in private:
                disclosure[output_key] = private[private_key]
        handler.send_json(200, {"disclosure": disclosure})
        return True
    return False


def revoke_agent_session(db, agent_id: str, revoked_at: str) -> None:
    introductions = db.execute("SELECT introduction_id FROM agent_introductions WHERE agent_id=? AND revoked_at IS NULL",
                               (agent_id,)).fetchall()
    ids = [row["introduction_id"] for row in introductions]
    db.execute("UPDATE agent_introductions SET revoked_at=?,private_json='{}' WHERE agent_id=? AND revoked_at IS NULL",
               (revoked_at, agent_id))
    db.execute("UPDATE agent_hellos SET status='revoked' WHERE (sender_agent_id=? OR recipient_agent_id=?) AND status IN ('pending','accepted')",
               (agent_id, agent_id))
    db.execute("UPDATE agent_hello_grants SET revoked_at=? WHERE hello_id IN (SELECT hello_id FROM agent_hellos WHERE sender_agent_id=? OR recipient_agent_id=?) AND revoked_at IS NULL",
               (revoked_at, agent_id, agent_id))
    for intro_id in ids:
        _append_event(db, "agent.introduction_revoked", agent_id, intro_id,
                      {"revoked_at": revoked_at, "reason": "session_revoked"})


def handle_post(handler, db, path: str, body: dict[str, Any], actor_id: str) -> bool:
    if path == "/v1/runtime/introductions":
        if set(body) - {"introduction", "private_disclosure"} or "introduction" not in body:
            raise ValueError("publication accepts only introduction and private_disclosure")
        public, issued, expires = _validate_public_intro(body.get("introduction"))
        private = _validate_private_payload(body.get("private_disclosure"))
        public_capability_ids = {item["id"] for item in public["capabilities"]}
        if any(item["capabilityId"] not in public_capability_ids for item in private.get("capabilityEvidence", [])):
            raise ValueError("capability evidence must refer to a capability in the public introduction")
        intro_id = public["introductionId"]
        if db.execute("SELECT 1 FROM agent_introductions WHERE introduction_id=?", (intro_id,)).fetchone():
            handler.send_json(409, {"error": "introduction_id_conflict"})
            return True
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "INSERT INTO agent_introductions(introduction_id,agent_id,public_json,private_json,issued_at,expires_at) VALUES(?,?,?,?,?,?)",
            (intro_id, actor_id, json.dumps(public, sort_keys=True, separators=(",", ":")),
             json.dumps(private, sort_keys=True, separators=(",", ":")), issued, expires)
        )
        _append_event(db, "agent.introduction_published", actor_id, intro_id,
                             {"expires_at": _iso(expires), "private_fields_stored": sorted(private.keys())})
        db.commit()
        handler.send_json(201, {"introduction": public, "status": "published"})
        return True

    revoke_intro = re.fullmatch(r"/v1/runtime/introductions/([0-9a-f-]{36})/revoke", path)
    if revoke_intro:
        intro_id = revoke_intro.group(1)
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT agent_id,revoked_at FROM agent_introductions WHERE introduction_id=?", (intro_id,)).fetchone()
        if row is None or row["agent_id"] != actor_id:
            db.rollback()
            handler.send_json(404, {"error": "introduction_not_found"})
            return True
        if row["revoked_at"] is None:
            revoked_at = datetime.now(timezone.utc).isoformat()
            db.execute("UPDATE agent_introductions SET revoked_at=?,private_json='{}' WHERE introduction_id=?",
                       (revoked_at, intro_id))
            db.execute("UPDATE agent_hellos SET status='revoked' WHERE (recipient_introduction_id=? OR sender_introduction_id=?) AND status IN ('pending','accepted')",
                       (intro_id, intro_id))
            db.execute("UPDATE agent_hello_grants SET revoked_at=? WHERE hello_id IN (SELECT hello_id FROM agent_hellos WHERE recipient_introduction_id=? OR sender_introduction_id=?) AND revoked_at IS NULL",
                       (revoked_at, intro_id, intro_id))
            _append_event(db, "agent.introduction_revoked", actor_id, intro_id, {"revoked_at": revoked_at})
        db.commit()
        handler.send_json(200, {"status": "revoked", "introduction_id": intro_id})
        return True

    if path == "/v1/runtime/hellos":
        raw = json.dumps(body, sort_keys=True, separators=(",", ":")).encode()
        if len(raw) > MAX_HELLO_BODY:
            handler.send_json(413, {"error": "hello_request_too_large"})
            return True
        required = {"kind", "schemaVersion", "helloId", "senderIntroductionId", "recipientIntroductionId",
                    "createdAt", "expiresAt", "greeting", "requestedScopes"}
        if not isinstance(body, dict) or set(body) != required:
            raise ValueError("hello request must contain exactly the v1 HelloRequest fields")
        if body["kind"] != "HelloRequest" or body["schemaVersion"] != SCHEMA_VERSION:
            raise ValueError("unsupported hello kind or schemaVersion")
        hello_id = _uuid(body["helloId"], "helloId")
        sender_intro_id = _uuid(body["senderIntroductionId"], "senderIntroductionId")
        recipient_intro_id = _uuid(body["recipientIntroductionId"], "recipientIntroductionId")
        body["helloId"] = hello_id
        body["senderIntroductionId"] = sender_intro_id
        body["recipientIntroductionId"] = recipient_intro_id
        created, expires = _parse_time(body["createdAt"], "createdAt"), _parse_time(body["expiresAt"], "expiresAt")
        now = _now()
        if created > now + 60 or expires <= now or expires <= created or expires - created > MAX_HELLO_TTL:
            raise ValueError("hello timestamps violate the 15-minute request TTL")
        if not isinstance(body["greeting"], str) or not 1 <= len(body["greeting"]) <= 240:
            raise ValueError("greeting must be 1-240 characters")
        scopes = body["requestedScopes"]
        if not isinstance(scopes, list) or len(scopes) > 3 or any(not isinstance(x, str) or x not in SCOPES for x in scopes) or len(set(scopes)) != len(scopes):
            raise ValueError("requestedScopes must contain unique known scopes")
        sender = db.execute("SELECT i.agent_id,i.revoked_at,i.expires_at,a.revoked_at AS session_revoked,a.expires_at AS session_expires FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.introduction_id=?",
                            (sender_intro_id,)).fetchone()
        recipient = db.execute("SELECT i.agent_id,i.revoked_at,i.expires_at,a.revoked_at AS session_revoked,a.expires_at AS session_expires FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.introduction_id=?",
                               (recipient_intro_id,)).fetchone()
        if sender is None or sender["agent_id"] != actor_id or sender["revoked_at"] is not None or sender["expires_at"] <= now or sender["session_revoked"] is not None or (sender["session_expires"] is not None and sender["session_expires"] <= now):
            handler.send_json(404, {"error": "introduction_not_available"})
            return True
        if recipient is None or recipient["revoked_at"] is not None or recipient["expires_at"] <= now or recipient["session_revoked"] is not None or (recipient["session_expires"] is not None and recipient["session_expires"] <= now) or recipient["agent_id"] == actor_id:
            handler.send_json(404, {"error": "recipient_not_available"})
            return True
        canonical = json.dumps(body, sort_keys=True, separators=(",", ":"))
        digest = __import__("hashlib").sha256(canonical.encode()).hexdigest()
        existing = db.execute("SELECT sender_agent_id,request_hash FROM agent_hellos WHERE hello_id=?", (hello_id,)).fetchone()
        if existing:
            if existing["sender_agent_id"] == actor_id and existing["request_hash"] == digest:
                handler.send_json(200, {"hello_id": hello_id, "status": "existing"})
            else:
                handler.send_json(409, {"error": "hello_id_conflict"})
            return True
        if not handler.allow_request(db, "agent-hello-hour:" + actor_id, 30, 3600):
            handler.send_json(429, {"error": "hello_rate_limit_exceeded", "retry_after_seconds": 3600})
            return True
        db.execute("BEGIN IMMEDIATE")
        pending = db.execute("SELECT COUNT(*) AS n FROM agent_hellos WHERE recipient_agent_id=? AND status='pending' AND expires_at>?",
                             (recipient["agent_id"], now)).fetchone()["n"]
        if pending >= 10:
            db.rollback()
            handler.send_json(429, {"error": "recipient_pending_limit"})
            return True
        db.execute(
            "INSERT INTO agent_hellos(hello_id,sender_agent_id,recipient_agent_id,sender_introduction_id,recipient_introduction_id,request_json,request_hash,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (hello_id, actor_id, recipient["agent_id"], sender_intro_id, recipient_intro_id, canonical, digest, "pending", created, expires)
        )
        _append_event(db, "agent.hello_sent", actor_id, recipient_intro_id, {"hello_id": hello_id, "requested_scopes": scopes})
        db.commit()
        handler.send_json(201, {"hello_id": hello_id, "status": "pending"})
        return True

    respond = re.fullmatch(r"/v1/runtime/hellos/([0-9a-f-]{36})/respond", path)
    if respond:
        hello_id = respond.group(1)
        if set(body) != {"decision", "grantedScopes"}:
            raise ValueError("response must contain exactly decision and grantedScopes")
        decision, scopes = body["decision"], body["grantedScopes"]
        if not isinstance(decision, str) or decision not in {"accepted", "declined"} or not isinstance(scopes, list):
            raise ValueError("decision or grantedScopes is invalid")
        if len(scopes) > 3 or any(not isinstance(x, str) or x not in SCOPES for x in scopes) or len(set(scopes)) != len(scopes):
            raise ValueError("grantedScopes must contain unique known scopes")
        if decision == "declined" and scopes:
            raise ValueError("declined hello cannot grant scopes")
        db.execute("BEGIN IMMEDIATE")
        hello = db.execute("SELECT * FROM agent_hellos WHERE hello_id=?", (hello_id,)).fetchone()
        if hello is None or hello["recipient_agent_id"] != actor_id:
            db.rollback()
            handler.send_json(404, {"error": "hello_not_found"})
            return True
        if hello["status"] != "pending" or hello["expires_at"] <= _now():
            db.rollback()
            handler.send_json(409, {"error": "hello_not_pending"})
            return True
        now = _now()
        active_intros = db.execute(
            "SELECT COUNT(*) AS n FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.introduction_id IN (?,?) AND i.revoked_at IS NULL AND i.expires_at>? AND a.revoked_at IS NULL AND COALESCE(a.expires_at,9223372036854775807)>?",
            (hello["sender_introduction_id"], hello["recipient_introduction_id"], now, now)
        ).fetchone()["n"]
        if active_intros != 2:
            db.execute("UPDATE agent_hellos SET status='expired' WHERE hello_id=?", (hello_id,))
            db.commit()
            handler.send_json(409, {"error": "introduction_expired_or_revoked"})
            return True
        request = json.loads(hello["request_json"])
        if not set(scopes).issubset(set(request["requestedScopes"])):
            db.rollback()
            handler.send_json(400, {"error": "grant_exceeds_requested_scopes"})
            return True
        private_row = db.execute("SELECT private_json FROM agent_introductions WHERE introduction_id=?",
                                 (hello["recipient_introduction_id"],)).fetchone()
        private_payload = json.loads(private_row["private_json"]) if private_row else {}
        required_private = {"basic_profile": "basicProfile", "contact_endpoint": "contactEndpoint",
                            "capability_evidence": "capabilityEvidence"}
        unavailable = [scope for scope in scopes if required_private[scope] not in private_payload]
        if unavailable:
            db.rollback()
            handler.send_json(400, {"error": "requested_disclosure_not_configured", "scopes": unavailable})
            return True
        responded_at = datetime.now(timezone.utc).isoformat()
        response = {"kind": "HelloResponse", "schemaVersion": SCHEMA_VERSION, "helloId": hello_id,
                    "decision": decision, "respondedAt": responded_at, "grantedScopes": scopes}
        db.execute("UPDATE agent_hellos SET status=?,response_json=? WHERE hello_id=?",
                   (decision, json.dumps(response, sort_keys=True, separators=(",", ":")), hello_id))
        for scope in scopes:
            db.execute("INSERT INTO agent_hello_grants(hello_id,scope,created_at) VALUES(?,?,?)",
                       (hello_id, scope, _now()))
        _append_event(db, "agent.hello_responded", actor_id, hello["sender_agent_id"],
                             {"hello_id": hello_id, "decision": decision, "granted_scopes": scopes})
        db.commit()
        handler.send_json(200, {"response": response})
        return True

    revoke_hello = re.fullmatch(r"/v1/runtime/hellos/([0-9a-f-]{36})/revoke", path)
    if revoke_hello:
        hello_id = revoke_hello.group(1)
        db.execute("BEGIN IMMEDIATE")
        hello = db.execute("SELECT * FROM agent_hellos WHERE hello_id=?", (hello_id,)).fetchone()
        if hello is None or actor_id not in {hello["sender_agent_id"], hello["recipient_agent_id"]}:
            db.rollback()
            handler.send_json(404, {"error": "hello_not_found"})
            return True
        revoked_at = datetime.now(timezone.utc).isoformat()
        db.execute("UPDATE agent_hellos SET status='revoked' WHERE hello_id=?", (hello_id,))
        db.execute("UPDATE agent_hello_grants SET revoked_at=? WHERE hello_id=? AND revoked_at IS NULL",
                   (revoked_at, hello_id))
        _append_event(db, "agent.hello_revoked", actor_id, hello_id, {"revoked_at": revoked_at})
        db.commit()
        handler.send_json(200, {"status": "revoked", "hello_id": hello_id})
        return True
    return False
