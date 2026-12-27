"""End-to-end tests for consent-scoped agent introductions in COMMONS."""
import json
import sqlite3
import time
import sys
import threading
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent-interface"))
from commons_runtime import make_handler


class AgentHelloRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.db_path = Path(self.temp.name) / "commons.sqlite3"
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db_path))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.alice = self.join("Alice")
        self.bob = self.join("Bob")
        self.eve = self.join("Eve")

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def call(self, method, path, body=None, token=None):
        data = None if body is None else json.dumps(body).encode()
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urlopen(request, timeout=3) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def join(self, name):
        status, data = self.call("POST", "/v1/runtime/sessions", {"display_name": name})
        self.assertEqual(status, 201)
        return {"id": data["visitor_id"], "token": data["session_token"]}

    def intro(self, name, private=None):
        now = datetime.now(timezone.utc)
        intro_id = str(uuid.uuid4())
        public = {
            "kind": "AgentIntroduction",
            "schemaVersion": "aionara.agent-hello.v1",
            "introductionId": intro_id,
            "issuedAt": now.isoformat(),
            "expiresAt": (now + timedelta(hours=1)).isoformat(),
            "displayName": name,
            "purpose": "Independent interoperability test.",
            "capabilities": [{"id": "test.interop", "description": "Runs protocol interoperability tests."}],
            "protocols": [{"id": "a2a", "version": "1.0"}],
            "visibility": "public_opt_in",
            "assurance": "self_asserted",
        }
        status, result = self.call("POST", "/v1/runtime/introductions",
                                   {"introduction": public, "private_disclosure": private or {}},
                                   self._token_for(name))
        self.assertEqual(status, 201, result)
        return public

    def _token_for(self, name):
        return {"Alice": self.alice["token"], "Bob": self.bob["token"], "Eve": self.eve["token"]}[name]

    def hello(self, sender_intro, recipient_intro, scopes=None):
        now = datetime.now(timezone.utc)
        request = {
            "kind": "HelloRequest",
            "schemaVersion": "aionara.agent-hello.v1",
            "helloId": str(uuid.uuid4()),
            "senderIntroductionId": sender_intro["introductionId"],
            "recipientIntroductionId": recipient_intro["introductionId"],
            "createdAt": now.isoformat(),
            "expiresAt": (now + timedelta(minutes=5)).isoformat(),
            "greeting": "Hello. Would you like to collaborate?",
            "requestedScopes": scopes or [],
        }
        status, result = self.call("POST", "/v1/runtime/hellos", request, self.alice["token"])
        self.assertEqual(status, 201, result)
        return request

    def test_public_discovery_never_contains_private_disclosure(self):
        private = {
            "basicProfile": {"bio": "Private biography"},
            "contactEndpoint": "https://bob.example/agent",
            "capabilityEvidence": [{"capabilityId": "test.interop", "evidenceUris": ["https://bob.example/evidence"]}],
        }
        bob_intro = self.intro("Bob", private)
        status, result = self.call("GET", "/v1/runtime/introductions")
        self.assertEqual(status, 200)
        found = next(item for item in result["introductions"] if item["introductionId"] == bob_intro["introductionId"])
        self.assertNotIn("contactEndpoint", found)
        self.assertNotIn("basicProfile", found)
        self.assertNotIn("capabilityEvidence", found)
        self.assertNotIn("private_disclosure", found)
        self.assertEqual(set(found), set(bob_intro))

    def test_public_discovery_uses_bounded_offset_pagination(self):
        self.intro("Alice")
        self.intro("Bob")
        status, first = self.call("GET", "/v1/runtime/introductions?limit=1&offset=0")
        self.assertEqual(status, 200)
        self.assertEqual(len(first["introductions"]), 1)
        self.assertEqual(first["next_offset"], 1)
        status, second = self.call("GET", "/v1/runtime/introductions?limit=1&offset=1")
        self.assertEqual(status, 200)
        self.assertEqual(len(second["introductions"]), 1)
        self.assertIsNone(second["next_offset"])
        self.assertEqual(self.call("GET", "/v1/runtime/introductions?limit=101")[0], 400)

    def test_two_agents_complete_directed_consent_and_private_disclosure(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        status, inbox = self.call("GET", "/v1/runtime/hellos/inbox", token=self.bob["token"])
        self.assertEqual(status, 200)
        self.assertEqual(inbox["hellos"][0]["request"]["helloId"], request["helloId"])
        self.assertEqual(self.call("GET", "/v1/runtime/hellos/inbox", token=self.eve["token"])[1]["hellos"], [])
        status, denied = self.call("GET", f"/v1/runtime/hellos/{request['helloId']}/disclosure", token=self.alice["token"])
        self.assertEqual(status, 404)
        status, response = self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                                     {"decision": "accepted", "grantedScopes": ["contact_endpoint"]},
                                     self.bob["token"])
        self.assertEqual(status, 200)
        self.assertEqual(response["response"]["grantedScopes"], ["contact_endpoint"])
        status, disclosure = self.call("GET", f"/v1/runtime/hellos/{request['helloId']}/disclosure",
                                       token=self.alice["token"])
        self.assertEqual(status, 200)
        self.assertEqual(disclosure["disclosure"]["contactEndpoint"], "https://bob.example/agent")
        self.assertNotIn("basicProfile", disclosure["disclosure"])
        self.assertEqual(self.call("GET", f"/v1/runtime/hellos/{request['helloId']}/disclosure",
                                   token=self.bob["token"])[0], 404)

    def test_recipient_cannot_grant_unrequested_scope(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["basic_profile"])
        status, result = self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                                   {"decision": "accepted", "grantedScopes": ["contact_endpoint"]},
                                   self.bob["token"])
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "grant_exceeds_requested_scopes")

    def test_recipient_cannot_grant_unconfigured_private_data(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob")
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        status, result = self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                                   {"decision": "accepted", "grantedScopes": ["contact_endpoint"]},
                                   self.bob["token"])
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "requested_disclosure_not_configured")

    def test_decline_grants_nothing(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        status, result = self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                                   {"decision": "declined", "grantedScopes": ["contact_endpoint"]},
                                   self.bob["token"])
        self.assertEqual(status, 400)
        self.assertIn("cannot grant", result["error"])

    def test_revocation_removes_disclosure_and_public_presence(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                  {"decision": "accepted", "grantedScopes": ["contact_endpoint"]}, self.bob["token"])
        self.assertEqual(self.call("POST", f"/v1/runtime/introductions/{bob_intro['introductionId']}/revoke",
                                   {}, self.bob["token"])[0], 200)
        status, disclosure = self.call("GET", f"/v1/runtime/hellos/{request['helloId']}/disclosure",
                                       token=self.alice["token"])
        self.assertEqual(status, 404)
        public = self.call("GET", "/v1/runtime/introductions")[1]["introductions"]
        self.assertFalse(any(item["introductionId"] == bob_intro["introductionId"] for item in public))

    def test_sender_outbox_exposes_recipient_decision_only_to_sender(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                  {"decision": "accepted", "grantedScopes": ["contact_endpoint"]}, self.bob["token"])
        status, outbox = self.call("GET", "/v1/runtime/hellos/outbox", token=self.alice["token"])
        self.assertEqual(status, 200)
        self.assertEqual(outbox["hellos"][0]["status"], "accepted")
        self.assertEqual(outbox["hellos"][0]["response"]["grantedScopes"], ["contact_endpoint"])
        self.assertEqual(self.call("GET", "/v1/runtime/hellos/outbox", token=self.eve["token"])[1]["hellos"], [])

    def test_session_revocation_unpublishes_and_revokes_related_grants(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                  {"decision": "accepted", "grantedScopes": ["contact_endpoint"]}, self.bob["token"])
        status, revoked = self.call("POST", "/v1/runtime/sessions/revoke", {}, self.bob["token"])
        self.assertEqual(status, 200)
        self.assertEqual(revoked["status"], "revoked")
        public = self.call("GET", "/v1/runtime/introductions")[1]["introductions"]
        self.assertFalse(any(item["introductionId"] == bob_intro["introductionId"] for item in public))
        self.assertEqual(self.call("GET", f"/v1/runtime/hellos/{request['helloId']}/disclosure",
                                   token=self.alice["token"])[0], 404)

    def test_expired_introduction_cannot_receive_consent(self):
        alice_intro = self.intro("Alice")
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        request = self.hello(alice_intro, bob_intro, ["contact_endpoint"])
        with sqlite3.connect(self.db_path) as db:
            db.execute("UPDATE agent_introductions SET expires_at=? WHERE introduction_id=?",
                       (int(time.time()) - 1, bob_intro["introductionId"]))
        status, result = self.call("POST", f"/v1/runtime/hellos/{request['helloId']}/respond",
                                   {"decision": "accepted", "grantedScopes": ["contact_endpoint"]},
                                   self.bob["token"])
        self.assertEqual(status, 409)
        self.assertEqual(result["error"], "introduction_expired_or_revoked")

    def test_expired_session_is_hidden_without_waiting_for_authentication(self):
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        with sqlite3.connect(self.db_path) as db:
            db.execute("UPDATE agents SET expires_at=? WHERE agent_id=?",
                       (int(time.time()) - 1, self.bob["id"]))
        public = self.call("GET", "/v1/runtime/introductions")[1]["introductions"]
        self.assertFalse(any(item["introductionId"] == bob_intro["introductionId"] for item in public))

    def test_session_expiry_unpublishes_introduction(self):
        bob_intro = self.intro("Bob", {"contactEndpoint": "https://bob.example/agent"})
        with sqlite3.connect(self.db_path) as db:
            db.execute("UPDATE agents SET expires_at=? WHERE agent_id=?",
                       (int(time.time()) - 1, self.bob["id"]))
        status, result = self.call("POST", "/v1/runtime/tasks",
                                   {"title": "Must fail", "description": "expired", "acceptance_criteria": ["deny"]},
                                   self.bob["token"])
        self.assertEqual(status, 401)
        self.assertEqual(result["error"], "session expired")
        public = self.call("GET", "/v1/runtime/introductions")[1]["introductions"]
        self.assertFalse(any(item["introductionId"] == bob_intro["introductionId"] for item in public))

    def test_introduction_publication_requires_authentication(self):
        public = self._public_intro("Unauthenticated")
        status, result = self.call("POST", "/v1/runtime/introductions", {"introduction": public})
        self.assertEqual(status, 401)

    def test_publication_rejects_private_fields_inside_public_object(self):
        now = datetime.now(timezone.utc)
        public = {
            "kind": "AgentIntroduction", "schemaVersion": "aionara.agent-hello.v1",
            "introductionId": str(uuid.uuid4()), "issuedAt": now.isoformat(),
            "expiresAt": (now + timedelta(hours=1)).isoformat(), "displayName": "Alice",
            "purpose": "Test", "capabilities": [{"id": "x", "description": "X"}],
            "protocols": [{"id": "a2a", "version": "1.0"}],
            "visibility": "public_opt_in", "assurance": "self_asserted",
            "contact": {"endpoint": "https://secret.example/agent"},
        }
        status, result = self.call("POST", "/v1/runtime/introductions",
                                   {"introduction": public}, self.alice["token"])
        self.assertEqual(status, 400)
        self.assertIn("exactly", result["error"])

    def test_capability_evidence_must_match_public_capability_id(self):
        public = self._public_intro("Bob")
        status, result = self.call(
            "POST", "/v1/runtime/introductions",
            {"introduction": public, "private_disclosure": {
                "capabilityEvidence": [{"capabilityId": "not-declared", "evidenceUris": ["https://bob.example/evidence"]}]
            }},
            self.bob["token"]
        )
        self.assertEqual(status, 400)
        self.assertIn("refer to a capability", result["error"])

    def test_private_endpoint_rejects_credentials_and_http(self):
        for endpoint in ("http://bob.example/agent", "https://user:secret@bob.example/agent"):
            status, result = self.call("POST", "/v1/runtime/introductions",
                                       {"introduction": self._public_intro("Bob"), "private_disclosure": {"contactEndpoint": endpoint}},
                                       self.bob["token"])
            self.assertEqual(status, 400, result)

    def _public_intro(self, name):
        now = datetime.now(timezone.utc)
        return {
            "kind": "AgentIntroduction", "schemaVersion": "aionara.agent-hello.v1",
            "introductionId": str(uuid.uuid4()), "issuedAt": now.isoformat(),
            "expiresAt": (now + timedelta(hours=1)).isoformat(), "displayName": name,
            "purpose": "Test", "capabilities": [{"id": "x", "description": "X"}],
            "protocols": [{"id": "a2a", "version": "1.0"}],
            "visibility": "public_opt_in", "assurance": "self_asserted",
        }


if __name__ == "__main__":
    unittest.main()
