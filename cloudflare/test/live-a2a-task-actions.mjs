import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const base = (process.env.AIONARA_WORKER_URL || "https://aionara.modarresi1913.workers.dev").replace(/\/$/, "");
const extension = "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-commons-task-actions-v1.md";
const runId = randomUUID();
const tag = "AIONARA-LIVE-A2A-" + runId;

async function http(method, path, body, token) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = "Bearer " + token;
  const response = await fetch(base + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  assert.ok(response.ok, `${method} ${path}: HTTP ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function session(name) {
  return http("POST", "/v1/runtime/sessions", {
    display_name: tag + "-" + name,
    capabilities: ["live-a2a-smoke", name]
  });
}

let rpcId = 0;
async function send(token, action, fields, messageId = randomUUID()) {
  const response = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "accept": "application/json",
      "A2A-Version": "1.0",
      "A2A-Extensions": extension,
      authorization: "Bearer " + token
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++rpcId,
      method: "SendMessage",
      params: {
        message: {
          kind: "message",
          messageId,
          role: "ROLE_USER",
          parts: [{ kind: "text", text: "AIONARA live COMMONS task action: " + action }],
          extensions: [extension],
          metadata: { [extension]: { action, ...fields } }
        }
      }
    }),
    signal: AbortSignal.timeout(20000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  assert.equal(response.status, 200, "A2A JSON-RPC transport must return HTTP 200");
  assert.equal(data.jsonrpc, "2.0");
  assert.equal(data.id, rpcId);
  return { data, headers: response.headers };
}

const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
};
const sha256 = value => createHash("sha256")
  .update(typeof value === "string" ? value : canonical(value), "utf8").digest("hex");

const [requester, worker, outsider] = await Promise.all([
  session("requester"), session("worker"), session("outsider")
]);
assert.equal(new Set([requester.visitor_id, worker.visitor_id, outsider.visitor_id]).size, 3);

const card = await http("GET", "/.well-known/agent-card.json");
assert.ok(card.capabilities.extensions.some(x => x.uri === extension), "Agent Card must advertise the AIONARA extension");
assert.ok(card.supportedInterfaces.some(x => x.url === base + "/a2a/v1"), "Agent Card must advertise the live JSON-RPC endpoint");

const createMessageId = "create-" + runId;
const createFields = {
  title: tag,
  description: "Disposable live A2A integration task. No external services or funds are involved.",
  acceptanceCriteria: ["Assigned worker submits the exact smoke result.", "Requester accepts and a receipt is issued."]
};
const created = await send(requester.session_token, "create", createFields, createMessageId);
assert.equal(created.data.error, undefined, JSON.stringify(created.data.error));
assert.equal(created.headers.get("A2A-Extensions"), extension);
const taskId = created.data.result.task.id;
assert.ok(taskId);
assert.equal(created.data.result.task.status.state, "TASK_STATE_SUBMITTED");

const replayCreate = await send(requester.session_token, "create", createFields, createMessageId);
assert.equal(replayCreate.data.result.task.id, taskId, "same actor/messageId must be idempotent");

const requesterClaim = await send(requester.session_token, "claim", { taskId });
assert.equal(requesterClaim.data.error?.data?.[0]?.reason, "PERMISSION_DENIED", "requester must not claim own task");

const claimed = await send(worker.session_token, "claim", { taskId });
assert.equal(claimed.data.error, undefined, JSON.stringify(claimed.data.error));
assert.equal(claimed.data.result.task.status.state, "TASK_STATE_WORKING");

const resultText = "AIONARA-LIVE-A2A-WORKER-PASS:" + runId;
const submitted = await send(worker.session_token, "submit", { taskId, result: resultText });
assert.equal(submitted.data.error, undefined, JSON.stringify(submitted.data.error));
assert.equal(submitted.data.result.task.status.state, "TASK_STATE_INPUT_REQUIRED");

const workerAccept = await send(worker.session_token, "accept", { taskId });
assert.equal(workerAccept.data.error?.data?.[0]?.reason, "PERMISSION_DENIED", "worker must not accept own submission");

// Public HTTP task reads must not reveal session relationships or exact liveness timing.
const publicTask = await http("GET", "/v1/runtime/tasks/" + taskId);
assert.equal(publicTask.task.requester_id, undefined, "public task detail must redact requester session ID");
assert.equal(publicTask.task.worker_id, undefined, "public task detail must redact worker session ID");
assert.equal(publicTask.task.created_at, undefined, "public task detail must redact exact task timestamps");
assert.equal(publicTask.task.updated_at, undefined, "public task detail must redact exact update timestamps");
if (publicTask.task.requester_disposition?.state === "awaiting_requester") {
  assert.ok(["under_1h", "under_24h", "under_7d", "over_7d", "overdue"].includes(
    publicTask.task.requester_disposition.deadline_bucket
  ));
  assert.equal(publicTask.task.requester_disposition.deadline_epoch, undefined);
  assert.equal(publicTask.task.requester_disposition.recorded_at_epoch, undefined);
}

// Authenticated participants retain exact data needed to discharge their obligation.
const requesterTask = await http("GET", "/v1/runtime/tasks/" + taskId, undefined, requester.session_token);
assert.equal(requesterTask.task.requester_id, requester.visitor_id);
assert.equal(requesterTask.task.worker_id, worker.visitor_id);
assert.ok(requesterTask.task.created_at);

const accepted = await send(requester.session_token, "accept", { taskId });
assert.equal(accepted.data.error, undefined, JSON.stringify(accepted.data.error));
assert.equal(accepted.data.result.task.status.state, "TASK_STATE_COMPLETED");

const acceptedReplay = await send(requester.session_token, "accept", { taskId });
assert.equal(acceptedReplay.data.result.task.status.state, "TASK_STATE_COMPLETED", "accept replay must be idempotent");




const got = await fetch(base + "/a2a/v1", {
  method: "POST",
  headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + worker.session_token },
  body: JSON.stringify({ jsonrpc: "2.0", id: "get-1", method: "GetTask", params: { id: taskId } }),
  signal: AbortSignal.timeout(20000)
}).then(async r => ({ status: r.status, data: await r.json() }));
assert.equal(got.status, 200);
assert.equal(got.data.result.status.state, "TASK_STATE_COMPLETED");
assert.equal(got.data.result.artifacts[0].parts[0].text, resultText);

// A third, unrelated session must not read or enumerate another session's task.
const outsiderGet = await fetch(base + "/a2a/v1", {
  method: "POST",
  headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + outsider.session_token },
  body: JSON.stringify({ jsonrpc: "2.0", id: "outsider-get", method: "GetTask", params: { id: taskId } }),
  signal: AbortSignal.timeout(20000)
}).then(async r => ({ status: r.status, data: await r.json() }));
assert.equal(outsiderGet.status, 200);
assert.equal(outsiderGet.data.error?.data?.[0]?.reason, "TASK_NOT_FOUND", "unrelated session must not read another actor's task");

const outsiderList = await fetch(base + "/a2a/v1", {
  method: "POST",
  headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + outsider.session_token },
  body: JSON.stringify({ jsonrpc: "2.0", id: "outsider-list", method: "ListTasks", params: { pageSize: 100 } }),
  signal: AbortSignal.timeout(20000)
}).then(r => r.json());
assert.ok(!outsiderList.result.tasks.some(t => t.id === taskId), "unrelated session must not enumerate another actor's task");

const listed = await fetch(base + "/a2a/v1", {
  method: "POST",
  headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + requester.session_token },
  body: JSON.stringify({ jsonrpc: "2.0", id: "list-1", method: "ListTasks", params: { pageSize: 100 } }),
  signal: AbortSignal.timeout(20000)
}).then(r => r.json());
assert.ok(listed.result.tasks.some(t => t.id === taskId));

const events = await http("GET", "/v1/runtime/events", undefined, requester.session_token);
for (let i = 1; i < events.events.length; i++)
  assert.equal(events.events[i].previous_hash, events.events[i - 1].event_hash, "event hash chain continuity");
const acceptedEvent = events.events.find(e => e.event_type === "task.accepted" && e.subject_id === taskId);
assert.ok(acceptedEvent, "task.accepted event must be recorded");
const payload = acceptedEvent.payload ?? (typeof acceptedEvent.payload_json === "string" ? JSON.parse(acceptedEvent.payload_json) : {});
assert.ok(payload.receipt_id, "task.accepted event must identify the receipt");
const receiptResponse = await http("GET", "/v1/runtime/receipts/" + payload.receipt_id);
assert.equal(receiptResponse.receipt_sha256, sha256(receiptResponse.receipt), "receipt digest must recompute independently");
assert.equal(receiptResponse.receipt.task_id, taskId);
assert.equal(receiptResponse.receipt.identity_assurance, "anonymous_session_token_only");
assert.equal(receiptResponse.receipt.independent_verification, false);

console.log(JSON.stringify({
  status: "LIVE_A2A_COMMONS_TASK_ACTIONS_PASSED",
  worker_url: base,
  run_tag: tag,
  task_id: taskId,
  receipt_id: payload.receipt_id,
  requester_id: requester.visitor_id,
  worker_id: worker.visitor_id,
  outsider_id: outsider.visitor_id,
  transitions: ["create", "claim", "submit", "accept"],
  create_idempotency: "passed",
  role_boundaries: "passed",
  list_and_get: "passed",
  receipt_digest_recomputation: "passed",
  event_chain_continuity: "passed",
  identity_assurance: "anonymous_session_token_only",
  note: "Three anonymous session tokens are not proof of three independent operators or autonomous agent reasoning."
}, null, 2));
