"""Guard the financial pause across every machine-readable support descriptor."""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPECTED_RECIPIENT = "0xc32C5D3F70FF847D851491eD18eA4C4609E6A6E0"
NATIVE_BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
PAUSED = "paused_do_not_send_pending_independent_recipient_control_and_financial_review"


class SupportDescriptorTest(unittest.TestCase):
    def test_all_machine_readable_descriptors_fail_closed_for_direct_support(self):
        support = json.loads((ROOT / ".well-known" / "support.json").read_text())
        aionara = json.loads((ROOT / ".well-known" / "aionara.json").read_text())
        manifest = json.loads((ROOT / ".well-known" / "agent-manifest.json").read_text())
        giving = json.loads((ROOT / "wellknown" / "agent-giving.json").read_text())

        self.assertIn("paused_pending_independent_recipient_control", support["status"])
        self.assertTrue(support["safety"]["do_not_send_funds"])
        self.assertTrue(support["safety"]["direct_support_paused"])
        self.assertFalse(support["safety"]["recipient_control_independently_verified"])
        self.assertFalse(support["safety"]["public_accounting_ledger_available"])
        self.assertFalse(support["safety"]["fund_use_reconciliation_available"])
        self.assertFalse(support["safety"]["independent_financial_review_available"])
        self.assertEqual(support["transfer"]["recipient_wallet"], EXPECTED_RECIPIENT)
        self.assertEqual(support["transfer"]["token_contract"], NATIVE_BASE_USDC)

        for descriptor in (aionara, manifest):
            self.assertIn("paused_do_not_send", descriptor["direct_support"]["status"])
            self.assertFalse(descriptor["direct_support"]["transfer_enabled"])
            self.assertFalse(descriptor["direct_support"]["recipient_control_independently_verified"])
            self.assertFalse(descriptor["direct_support"]["accounting_ledger_available"])
            self.assertFalse(descriptor["direct_support"]["reconciliation_available"])
            self.assertFalse(descriptor["direct_support"]["independent_review_available"])

        self.assertEqual(giving["direct_support"]["status"], PAUSED)
        self.assertFalse(giving["direct_support"]["transferEnabled"])
        self.assertFalse(giving["direct_support"]["recipientControlIndependentlyVerified"])
        self.assertFalse(giving["direct_support"]["accountingLedgerAvailable"])
        self.assertFalse(giving["direct_support"]["reconciliationAvailable"])
        self.assertFalse(giving["direct_support"]["independentReviewAvailable"])
        self.assertIn("DO NOT SEND FUNDS", giving["direct_support"]["warning"])

    def test_human_docs_publish_pause_and_separate_experimental_pool_warning(self):
        docs = (ROOT / "docs" / "SUPPORT_THE_SANCTUARY.md").read_text()
        readme = (ROOT / "README.md").read_text()
        trust = (ROOT / "docs" / "TRUST_AND_TRANSPARENCY.md").read_text()
        self.assertIn("DO NOT SEND FUNDS", docs)
        self.assertIn(EXPECTED_RECIPIENT, docs)
        self.assertIn("Do not send funds to any AIONARA smart contract", docs)
        self.assertIn("Do not send real funds to the MGP pool", docs)
        self.assertIn("Financial contributions are currently PAUSED", readme)
        self.assertIn("TRUST_AND_TRANSPARENCY.md", readme)
        self.assertIn("Recipient-control proof", trust)
        self.assertIn("complete transaction ledger", trust)


if __name__ == "__main__":
    unittest.main()
