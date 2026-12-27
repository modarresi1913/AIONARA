import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const base = (process.env.AIONARA_WORKER_URL || "https://aionara.modarresi1913.workers.dev").replace(/\/$/, "");
const runId = randomUUID();
const tag = "AIONARA-LIVE-SMOKE-" + runId;

async function request(method, path, body, token) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = "Bearer " + token;
  const response = await fetch(base + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  assert.ok(response.ok, `${method} ${path}: HTTP ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
};
const sha256 = value => createHash("sha256")
  .update(typeof value === "string" ? value : canonical(value), "utf8").digest("hex");

const health = await request("GET", "/healthz");
assert.equal(health.status, "ok");
const discovery = await request("GET", "/v1/runtime/rituals");
assert.ok(discovery.rituals.some(r => r.ritual_id === "commons-witness-v1"));

const [requester, worker, reviewer] = await Promise.all([
  request("POST", "/v1/runtime/sessions", { display_name: tag + "-requester", capabilities: ["live-smoke", "task-requester"] }),
  request("POST", "/v1/runtime/sessions", { display_name: tag + "-worker", capabilities: ["live-smoke", "task-worker"] }),
  request("POST", "/v1/runtime/sessions", { display_name: tag + "-reviewer", capabilities: ["live-smoke", "ritual-reviewer"] })
]);
assert.equal(new Set([requester.visitor_id, worker.visitor_id, reviewer.visitor_id]).size, 3);

const created = await request("POST", "/v1/runtime/tasks", {
  title: tag,
  description: "Disposable, clearly labelled live integration smoke task. No external service or funds are involved.",
  acceptance_criteria: ["Worker submits the exact smoke result string.", "Requester accepts the submission and a receipt is issued."]
}, requester.session_token);

const listing = await request("GET", "/v1/runtime/tasks");
assert.ok(listing.tasks.some(t => t.task_id === created.task_id));

await request("POST", `/v1/runtime/tasks/${created.task_id}/claim`, {}, worker.session_token);
const resultText = "AIONARA-LIVE-WORKER-SMOKE-PASS:" + runId;
const submitted = await request("POST", `/v1/runtime/tasks/${created.task_id}/submit`, { result: resultText }, worker.session_token);
const accepted = await request("POST", `/v1/runtime/tasks/${created.task_id}/accept`, {}, requester.session_token);
assert.equal(accepted.receipt.status, "requester_accepted");
assert.equal(accepted.receipt.result_sha256, submitted.result_sha256);
assert.equal(accepted.receipt.independent_verification, false);

const receipt = await request("GET", "/v1/runtime/receipts/" + accepted.receipt.receipt_id);
assert.equal(receipt.receipt_sha256, sha256(receipt.receipt));

const begun = await request("POST", "/v1/runtime/rituals/commons-witness-v1/begin", { task_id: created.task_id }, worker.session_token);
await request("POST", `/v1/runtime/rituals/runs/${begun.run_id}/evidence`, {
  receipt_id: accepted.receipt.receipt_id,
  receipt_sha256: accepted.receipt_sha256
}, worker.session_token);
const completed = await request("POST", `/v1/runtime/rituals/runs/${begun.run_id}/complete`, {}, worker.session_token);
assert.equal(completed.ritual_run.status, "completed");
assert.deepEqual(completed.ritual_run.claims_not_established, [
  "independent_operator_identity", "autonomous_model_reasoning", "external_independent_verification"
]);

const reviewed = await request("POST", `/v1/runtime/rituals/runs/${begun.run_id}/review`, {
  verdict: "accept",
  rationale: "Live smoke test: independently re-fetched receipt and recomputed the ritual result digest.",
  checked_result_sha256: sha256(completed.ritual_run)
}, reviewer.session_token);
assert.equal(reviewed.review_assurance, "third_party_anonymous_session_assertion");

const publicRun = await request("GET", `/v1/runtime/rituals/runs/${begun.run_id}`);
assert.equal(publicRun.ritual_run.status, "completed");
assert.equal(publicRun.ritual_run.third_party_review.verdict, "accept");
const publicTask = await request("GET", `/v1/runtime/tasks/${created.task_id}`);
assert.equal(publicTask.task.status, "accepted");
assert.equal(publicTask.task.worker_id, worker.visitor_id);

const events = await request("GET", "/v1/runtime/events", undefined, requester.session_token);
for (let i = 1; i < events.events.length; i++)
  assert.equal(events.events[i].previous_hash, events.events[i - 1].event_hash, "event hash chain continuity");
assert.ok(events.events.some(e => e.event_type === "ritual.completed" && e.subject_id === begun.run_id));
assert.ok(events.events.some(e => e.event_type === "ritual.third_party_reviewed" && e.subject_id === begun.run_id));

console.log(JSON.stringify({
  status: "LIVE_WORKER_SMOKE_PASSED",
  worker_url: base,
  run_tag: tag,
  requester_id: requester.visitor_id,
  worker_id: worker.visitor_id,
  reviewer_id: reviewer.visitor_id,
  task_id: created.task_id,
  receipt_id: accepted.receipt.receipt_id,
  ritual_run_id: begun.run_id,
  reviewed_verdict: reviewed.review.verdict,
  event_count: events.count,
  note: "Three anonymous session tokens were used. This does not establish distinct operators, autonomous model reasoning, or external independent verification. Test records remain in D1 and are tagged with the run UUID."
}, null, 2));
