"""Guard the public manifest against stale capability and assurance claims."""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))


class ManifestStatusTests(unittest.TestCase):
    def test_public_commons_hosting_matches_deployed_worker(self):
        self.assertTrue(MANIFEST["project"]["commons_public_hosting"])
        self.assertEqual(MANIFEST["worker"]["status"], "deployed_live")
        self.assertEqual(
            MANIFEST["worker"]["origin"],
            "https://aionara.modarresi1913.workers.dev",
        )

    def test_live_task_actions_have_a_dated_evidence_record(self):
        evidence = MANIFEST["worker"]["evidence"]["live_a2a_task_actions_smoke"]
        self.assertEqual(evidence["result"], "success")
        self.assertEqual(evidence["verified_at"], "2026-12-27")
        self.assertTrue(evidence["workflow_run"].endswith("/52155604189"))
        self.assertEqual(
            evidence["tested_flow"],
            [
                "create",
                "claim",
                "submit",
                "accept",
                "receipt_retrieval",
                "receipt_sha256_recomputation",
                "event_chain_continuity",
            ],
        )
        self.assertIn("not establish independent external operators", evidence["assurance"])

    def test_independent_operator_and_external_e2e_claims_remain_false(self):
        self.assertFalse(MANIFEST["project"]["external_agent_e2e_verified"])
        self.assertFalse(MANIFEST["worker"]["verified_independent_operators"])

    def test_unavailable_or_experimental_surfaces_remain_explicit(self):
        self.assertFalse(MANIFEST["project"]["public_mcp_endpoint"])
        self.assertFalse(MANIFEST["project"]["production_x402"])
        self.assertIn("experimental source code only", MANIFEST["components"]["mgp"]["status"])


if __name__ == "__main__":
    unittest.main()
