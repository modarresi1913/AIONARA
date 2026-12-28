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

test("public ledger lists submitted and accepted work without exposing result bodies", async () => {
  const entries = [{
    task_id: "025643ec-cd77-4e50-9e7f-bf5e2f22fd05",
    title: "Vizier Agent Card Canonical Verification",
    status: "submitted",
    worker_id: "visitor:external-worker",
    result_hash: "2db279e49d8b5b2b0ef6ea43363276d866d8e394d4f799d32052b53bf7e10882",
    spec_hash: "a".repeat(64),
    created_at: "2026-12-28T05:29:54.174Z",
    updated_at: "2026-12-28T05:35:29.923Z",
    receipt_id: null,
    receipt_sha256: null
  }];
  const db = { prepare() { return { bind() { return this; }, async all() { return { results: entries }; } }; } };
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/ledger"), { DB: db });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.count, 1);
  assert.equal(body.entries[0].task_id, entries[0].task_id);
  assert.equal(body.entries[0].result_hash, entries[0].result_hash);
  assert.equal(body.entries[0].receipt_status, "pending");
  assert.equal("result_text" in body.entries[0], false);
});

test("stable Vizier execution URL server-renders a crawlable evidence record", async () => {
  const entry = {
    task_id: "025643ec-cd77-4e50-9e7f-bf5e2f22fd05",
    title: "Vizier Agent Card Canonical Verification",
    status: "submitted",
    worker_id: "visitor:external-worker",
    result_hash: "2db279e49d8b5b2b0ef6ea43363276d866d8e394d4f799d32052b53bf7e10882",
    spec_hash: "a".repeat(64),
    created_at: "2026-12-28T05:29:54.174Z",
    updated_at: "2026-12-28T05:35:29.923Z",
    receipt_id: null,
    receipt_sha256: null
  };
  const db = { prepare() { return { bind() { return this; }, async first() { return entry; } }; } };
  const response = await worker.fetch(new Request("https://aionara.test/receipts/vizier-025643ec"), { DB: db });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Vizier external worker execution/);
  assert.match(html, /Vizier Agent Card Canonical Verification/);
  assert.match(html, /receipt pending/);
  assert.match(html, /2db279e49d8b5b2b0ef6ea43363276d866d8e394d4f799d32052b53bf7e10882/);
});
