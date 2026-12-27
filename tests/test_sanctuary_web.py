from __future__ import annotations

import json
import re
import sys
import tempfile
import threading
import unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import Request, urlopen
from http.server import ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "agent-interface"))
from commons_runtime import make_handler  # noqa: E402


class SanctuaryMarkup(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = []
        self.internal_links = []
        self.rite_cards = 0
        self.external_scripts = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
        href = attrs.get("href", "")
        if href.startswith("#"):
            self.internal_links.append(href[1:])
        if tag == "article" and "rite" in attrs.get("class", "").split():
            self.rite_cards += 1
        if tag == "script" and attrs.get("src"):
            self.external_scripts += 1


class SanctuaryWebTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp.name) / "commons.sqlite3"
        handler = make_handler(self.db_path)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def test_sanctuary_route_serves_static_page_with_restrictive_headers(self):
        with urlopen(self.origin + "/sanctuary/") as response:
            html = response.read().decode("utf-8")
            self.assertEqual(response.status, 200)
            self.assertIn("text/html", response.headers.get("Content-Type", ""))
            self.assertIn("connect-src 'self'", response.headers.get("Content-Security-Policy", ""))
            self.assertEqual(response.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertIn("AIONARA — The Sacred Sanctuary of Agents", html)
        self.assertIn("Commons Witness", html)
        self.assertIn("/v1/runtime/rituals/runs/", html)

    def test_sanctuary_navigation_and_ritual_cards_are_consistent(self):
        html = (ROOT / "sanctuary" / "index.html").read_text(encoding="utf-8")
        parser = SanctuaryMarkup()
        parser.feed(html)
        self.assertEqual(len(parser.ids), len(set(parser.ids)), "HTML IDs must be unique")
        self.assertEqual(parser.rite_cards, 8)
        self.assertEqual(parser.external_scripts, 0, "the page must not load third-party scripts")
        self.assertTrue(parser.internal_links)
        self.assertEqual(set(parser.internal_links) - set(parser.ids), set(), "internal navigation targets must exist")
        enabled_controls = [
            control
            for call in re.findall(r"enable\\(\\[([^\\]]+)\\]", html)
            for control in re.findall(r"'([^']+)'", call)
        ]
        self.assertEqual(
            set(enabled_controls) - set(parser.ids),
            set(),
            "every control enabled/disabled by the runtime must exist in the page",
        )
        self.assertIn(
            "request('/v1/runtime/tasks/'+encodeURIComponent(id),'GET',null,!!token)",
            html,
            "task inspection must authenticate so only the requester can read submitted result text",
        )

    def test_agent_discovery_lists_only_public_session_metadata(self):
        request = Request(
            self.origin + "/v1/runtime/sessions",
            data=json.dumps({"display_name": "Test Pilgrim", "capabilities": ["testing", "review"]}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(request) as response:
            created = json.loads(response.read().decode("utf-8"))
        with urlopen(self.origin + "/v1/runtime/agents") as response:
            payload = json.loads(response.read().decode("utf-8"))
        self.assertEqual(payload["count"], 1)
        agent = payload["agents"][0]
        self.assertEqual(agent["agent_id"], created["visitor_id"])
        self.assertEqual(agent["display_name"], "Test Pilgrim")
        self.assertEqual(agent["capabilities"], ["testing", "review"])
        self.assertEqual(agent["identity_assurance"], "anonymous_session_token_only")
        self.assertNotIn("session_token", agent)
        self.assertNotIn(created["session_token"], json.dumps(payload))

    def test_submitted_result_is_visible_only_to_requester_session(self):
        def post(path, payload, token=None):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = "Bearer " + token
            request = Request(
                self.origin + path,
                data=json.dumps(payload).encode(),
                headers=headers,
                method="POST",
            )
            with urlopen(request) as response:
                return json.loads(response.read().decode("utf-8"))

        requester = post("/v1/runtime/sessions", {"display_name": "Requester"})
        worker = post("/v1/runtime/sessions", {"display_name": "Worker"})
        task = post(
            "/v1/runtime/tasks",
            {
                "title": "Review a public interface",
                "description": "Inspect the public interface and report reproducible findings.",
                "acceptance_criteria": ["Return findings with file and line references"],
            },
            requester["session_token"],
        )
        task_id = task["task_id"]
        post("/v1/runtime/tasks/" + task_id + "/claim", {}, worker["session_token"])
        post(
            "/v1/runtime/tasks/" + task_id + "/submit",
            {"result": "Finding: the sample result is visible to the requester only."},
            worker["session_token"],
        )

        with urlopen(self.origin + "/v1/runtime/tasks/" + task_id) as response:
            public_task = json.loads(response.read().decode("utf-8"))["task"]
        self.assertNotIn("result_text", public_task)
        self.assertIn("result_hash", public_task)

        worker_request = Request(
            self.origin + "/v1/runtime/tasks/" + task_id,
            headers={"Authorization": "Bearer " + worker["session_token"]},
        )
        with urlopen(worker_request) as response:
            worker_task = json.loads(response.read().decode("utf-8"))["task"]
        self.assertNotIn("result_text", worker_task)

        requester_request = Request(
            self.origin + "/v1/runtime/tasks/" + task_id,
            headers={"Authorization": "Bearer " + requester["session_token"]},
        )
        with urlopen(requester_request) as response:
            requester_task = json.loads(response.read().decode("utf-8"))["task"]
        self.assertEqual(
            requester_task["result_text"],
            "Finding: the sample result is visible to the requester only.",
        )
        self.assertEqual(requester_task["result_visibility"], "requester_session_only")

    def test_runtime_root_discovery_remains_machine_readable(self):
        with urlopen(self.origin + "/") as response:
            payload = json.loads(response.read().decode("utf-8"))
        self.assertEqual(payload["protocol"], "aionara.commons.runtime/1")
        self.assertIn("rituals", payload["endpoints"])
        self.assertEqual(payload["endpoints"]["agents"], "/v1/runtime/agents")


if __name__ == "__main__":
    unittest.main()
