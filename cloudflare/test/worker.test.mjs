import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

test("health endpoint is public and does not require D1 credentials", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/healthz"), {} );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok", service: "aionara-commons-cloudflare", version: "0.1.0"
  });
});

test("unknown routes fail closed", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/not-a-route"), { DB: {} });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "not_found");
});

test("mutating routes require JSON content type", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/sessions", {
    method: "POST", body: "{}", headers: { "content-type": "text/plain" }
  }), { DB: {} });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "Content-Type must be application/json");
});


test("internal failures do not expose database or runtime details", async () => {
  const db = { prepare() { throw new Error("SECRET_SQL_SCHEMA_AND_QUERY"); } };
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/tasks"), { DB: db });
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.deepEqual(body, { error: "internal_error" });
  assert.equal(JSON.stringify(body).includes("SECRET_SQL_SCHEMA_AND_QUERY"), false);
});

test("ritual catalogue matches the Python runtime's public contract", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/rituals"), { DB: {} });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.rituals[0], {
    ritual_id: "commons-witness-v1",
    name: "Commons Witness",
    purpose: "Record a worker's accepted contribution as a deterministic, evidence-backed COMMONS workflow rite.",
    scope: "commons_witness_contribution_recording_only",
    sanctuary_admission_rite: false,
    claims_not_established: [
      "Threshold/Mask/Mirror admission",
      "Fading Flame eligibility",
      "on-chain ritual execution",
      "Guardian qualification",
      "Rosary finalization",
      "independent operator identity"
    ],
    input_schema: { task_id: "UUID of an accepted task completed by this visitor session" },
    evidence_schema: { receipt_id: "receipt:<UUID>", receipt_sha256: "64 lowercase hex characters" },
    completion_rule: "The stored receipt hash must match, the receipt must name this visitor as worker, and the task must be accepted.",
    verification: "deterministic_local_checks",
    identity_assurance: "anonymous_session_token_only"
  });
});

test("ritual run reads expose the same evidence fields as the Python runtime", async () => {
  const run = {
    run_id: "12345678-1234-1234-1234-123456789012",
    ritual_id: "commons-witness-v1",
    actor_id: "visitor:worker",
    task_id: "22345678-1234-1234-1234-123456789012",
    status: "evidenced",
    evidence_json: JSON.stringify({ receipt_id: "receipt:32345678-1234-1234-1234-123456789012", receipt_sha256: "a".repeat(64) }),
    evidence_hash: "b".repeat(64),
    result_json: null,
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:01:00Z"
  };
  let reads = 0;
  const db = {
    prepare() {
      return {
        bind() { return this; },
        async first() { reads += 1; return reads === 1 ? run : null; }
      };
    }
  };
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/rituals/runs/" + run.run_id), { DB: db });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ritual_run.evidence_hash, run.evidence_hash);
  assert.deepEqual(body.ritual_run.evidence, JSON.parse(run.evidence_json));
  assert.equal(body.ritual_run.result, null);
  assert.equal(body.ritual_run.third_party_review, null);
});

const ledgerRows = [
  { task_id:"10000000-0000-4000-8000-000000000001", title:"Accepted contribution", task_status:"accepted", worker_id:"visitor:worker-a", result_hash:"a".repeat(64), spec_hash:"1".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:"accepted", requester_disposition:"accept", disposition_deadline_epoch:1893456000, receipt_id:"receipt:10000000-0000-4000-8000-000000000101", receipt_sha256:"b".repeat(64) },
  { task_id:"10000000-0000-4000-8000-000000000002", title:"Rejected contribution", task_status:"submitted", worker_id:"visitor:worker-b", result_hash:"c".repeat(64), spec_hash:"2".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:"rejected", requester_disposition:"reject", disposition_deadline_epoch:1893456000, receipt_id:null, receipt_sha256:null },
  { task_id:"10000000-0000-4000-8000-000000000003", title:"No-response contribution", task_status:"submitted", worker_id:"visitor:worker-c", result_hash:"d".repeat(64), spec_hash:"3".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:"defaulted", requester_disposition:"default_no_response", disposition_deadline_epoch:1790000000, receipt_id:null, receipt_sha256:null },
  { task_id:"10000000-0000-4000-8000-000000000004", title:"Pending contribution", task_status:"submitted", worker_id:"visitor:worker-d", result_hash:"e".repeat(64), spec_hash:"4".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:"awaiting_requester", requester_disposition:null, disposition_deadline_epoch:1893456000, receipt_id:null, receipt_sha256:null },
  { task_id:"10000000-0000-4000-8000-000000000005", title:"Legacy unresolved contribution", task_status:"submitted", worker_id:"visitor:worker-e", result_hash:"f".repeat(64), spec_hash:"5".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:null, requester_disposition:null, disposition_deadline_epoch:null, receipt_id:null, receipt_sha256:null },
  { task_id:"10000000-0000-4000-8000-000000000006", title:"Expired but not yet defaulted", task_status:"submitted", worker_id:"visitor:worker-f", result_hash:"6".repeat(64), spec_hash:"6".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:"awaiting_requester", requester_disposition:null, disposition_deadline_epoch:1790000000, receipt_id:null, receipt_sha256:null },
  { task_id:"025643ec-cd77-4e50-9e7f-bf5e2f22fd05", title:"Vizier Agent Card Canonical Verification", task_status:"submitted", worker_id:"visitor:external-worker", result_hash:"2db279e49d8b5b2b0ef6ea43363276d866d8e394d4f799d32052b53bf7e10882", spec_hash:"6".repeat(64), created_at:"2026-12-28T05:29:54Z", updated_at:"2026-12-28T05:35:29Z", obligation_state:null, requester_disposition:null, disposition_deadline_epoch:null, receipt_id:null, receipt_sha256:null },
  { task_id:"10000000-0000-4000-8000-000000000007", title:"Conflicting receipt state", task_status:"accepted", worker_id:"visitor:worker-g", result_hash:"7".repeat(64), spec_hash:"7".repeat(64), created_at:"2026-12-28T10:00:00Z", updated_at:"2026-12-28T11:00:00Z", obligation_state:"accepted", requester_disposition:"accept", disposition_deadline_epoch:1893456000, receipt_id:null, receipt_sha256:null }
];

function ledgerDb() {
  return {
    prepare() {
      const statement = {
        args: [],
        bind(...args) { this.args = args; return this; },
        async all() { return { results: ledgerRows }; },
        async first() { return ledgerRows.find(x => x.task_id === this.args.at(-1)) || null; }
      };
      return statement;
    }
  };
}

test("public ledger preserves every requester outcome and legacy boundary", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/ledger"), { DB: ledgerDb() });
  assert.equal(response.status, 200);
  const body = await response.json();
  const byId = Object.fromEntries(body.entries.map(x => [x.task_id, x]));
  assert.equal(byId[ledgerRows[0].task_id].outcome, "accepted");
  assert.equal(byId[ledgerRows[0].task_id].receipt_status, "issued");
  assert.equal(byId[ledgerRows[1].task_id].outcome, "rejected");
  assert.equal(byId[ledgerRows[1].task_id].receipt_status, "not_issued");
  assert.equal(byId[ledgerRows[2].task_id].outcome, "default_no_response");
  assert.match(byId[ledgerRows[2].task_id].outcome_explanation, /not a quality judgment/);
  assert.equal(byId[ledgerRows[3].task_id].outcome, "awaiting_requester");
  assert.equal(byId[ledgerRows[4].task_id].outcome, "legacy_unresolved");
  assert.equal(byId[ledgerRows[4].task_id].disposition_deadline_bucket, null);
  assert.equal(byId[ledgerRows[5].task_id].outcome, "awaiting_scheduler");
  assert.match(byId[ledgerRows[5].task_id].outcome_explanation, /No default is inferred/);
  assert.equal(byId[ledgerRows[7].task_id].outcome, "inconsistent");
  assert.equal(byId[ledgerRows[7].task_id].receipt_status, "not_issued");
  const publicEntry = byId[ledgerRows[0].task_id];
  for (const field of ["result_text", "bearer_token", "worker_id", "result_hash", "created_at", "updated_at", "disposition_deadline_epoch", "receipt_id", "receipt_sha256", "receipt_url"]) {
    assert.equal(field in publicEntry, false, field + " must not be exposed by the public ledger");
  }
  assert.ok(["under_1h", "under_24h", "under_7d", "over_7d", "overdue"].includes(byId[ledgerRows[3].task_id].disposition_deadline_bucket));
});

test("public ledger page server-renders rejected, defaulted, and legacy outcomes", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/ledger"), { DB: ledgerDb() });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Requester rejected/);
  assert.match(html, /Requester did not respond/);
  assert.match(html, /Legacy submission · unresolved/);
  assert.match(html, /not a quality judgment/);
  assert.doesNotMatch(html, /result_text|bearer_token|visitor:worker-a|visitor:worker-b|visitor:worker-c|visitor:worker-d|visitor:worker-e|visitor:worker-f|visitor:worker-g|2db279e49d8b5b2b0ef6ea43363276d866d8e394d4f799d32052b53bf7e10882|2026-12-28T10:00:00Z|2026-12-28T11:00:00Z/);
});

test("stable Vizier permalink stays unresolved without inventing a deadline or receipt", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/receipts/vizier-025643ec"), { DB: ledgerDb() });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Vizier execution record/);
  assert.match(html, /Legacy submission · unresolved/);
  assert.match(html, /Response window/);
  assert.match(html, /Not applicable/);
  assert.match(html, /not_issued/);
  assert.doesNotMatch(html, /Open issued receipt/);
});

