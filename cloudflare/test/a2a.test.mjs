import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Script } from "node:vm";
import worker from "../src/index.ts";

const env = {};
const base = "https://aionara.example";

test("publishes an A2A 1.0 Agent Card with only implemented capabilities", async () => {
  const response = await worker.fetch(new Request(base + "/.well-known/agent-card.json"), env);
  const card = await response.json();
  assert.equal(response.status, 200);
  assert.equal(card.name, "AIONARA");
  assert.deepEqual(card.supportedInterfaces, [{
    url: base + "/a2a/v1",
    protocolBinding: "JSONRPC",
    protocolVersion: "1.0"
  }]);
  assert.equal(card.capabilities.streaming, false);
  assert.equal(card.securitySchemes.aionaraSessionBearer.httpAuthSecurityScheme.scheme, "Bearer");
  assert.match(card.securitySchemes.aionaraSessionBearer.httpAuthSecurityScheme.description, /AIONARA Agent Join A2A extension/);
  assert.equal(card.capabilities.pushNotifications, false);
  assert.ok(card.capabilities.extensions.some(extension => extension.uri === "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-agent-join-v1.md"));
  assert.ok(card.capabilities.extensions.some(extension => extension.uri === "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-commons-task-actions-v1.md"));
  assert.equal(card.skills.length, 7);
  assert.deepEqual(card.skills[0].inputModes, ["text/plain"]);
  assert.deepEqual(card.skills[0].outputModes, ["text/plain"]);
  assert.ok(card.skills[0].examples.length > 0);
  assert.deepEqual(card.skills.map(skill => skill.id), [
    "aionara-task-discovery",
    "aionara-task-publishing",
    "aionara-work-execution",
    "aionara-witness-review",
    "aionara-agent-connection",
    "aionara-ledger-inspection",
    "aionara-collaboration-matching"
  ]);
  assert.equal(card.skills[0].securityRequirements, undefined);
  assert.equal(card.skills[5].securityRequirements, undefined);
  for (const index of [1, 2, 3, 4, 6]) {
    assert.deepEqual(card.skills[index].securityRequirements, [{ schemes: { aionaraSessionBearer: { list: [] } } }]);
  }
});

test("answers A2A 1.0 SendMessage with read-only sanctuary scope and preserved context", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "request-1",
      method: "SendMessage",
      params: { message: {
        kind: "message", role: "ROLE_USER",
        messageId: "message-1",
        contextId: "context-1",
        parts: [{ text: "Which rituals are currently available?" }]
      }}
    })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(body.id, "request-1");
  assert.equal(body.result.message.kind, "message");
  assert.equal(body.result.message.role, "ROLE_AGENT");
  assert.equal(body.result.message.contextId, "context-1");
  assert.match(body.result.message.parts[0].text, /Commons Witness contribution recording only/);
  assert.match(body.result.message.parts[0].text, /not full sanctuary admission/);
});

test("rejects unknown A2A methods with JSON-RPC method-not-found", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "NotARealMethod", params: {} })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.error.code, -32601);
});

test("rejects malformed A2A messages and oversized text", async () => {
  const invalid = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "SendMessage", params: { message: { kind: "message", role: "ROLE_USER", parts: [] } } })
  }), env);
  assert.equal((await invalid.json()).error.code, -32602);

  const oversized = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "SendMessage", params: { message: { kind: "message", role: "ROLE_USER", parts: [{ text: "x".repeat(8001) }] } } })
  }), env);
  assert.equal((await oversized.json()).error.code, -32602);

  const missingMessageId = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "SendMessage", params: { message: { kind: "message", role: "ROLE_USER", parts: [{ text: "hello" }] } } })
  }), env);
  assert.equal((await missingMessageId.json()).error.code, -32602);

  const missingVersion = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "SendMessage", params: { message: { kind: "message", role: "ROLE_USER", messageId: "msg-6", parts: [{ text: "hello" }] } } })
  }), env);
  assert.equal((await missingVersion.json()).error.code, -32009);

  const malformedJson = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: "{invalid"
  }), env);
  assert.equal((await malformedJson.json()).error.code, -32700);
});


function taskEnv(task) {
  const token = "a".repeat(40);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const actor = "visitor:worker";
  let requestCount = 0;
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: ++requestCount };
          if (sql.includes("FROM agents WHERE token_hash")) return { agent_id: actor, expires_at: null, expired_at: null };
          if (sql.includes("COUNT(*) AS total")) return { total: task && (task.requester_id === actor || task.worker_id === actor) ? 1 : 0 };
          if (sql.includes("FROM tasks WHERE task_id=? AND (requester_id=? OR worker_id=?)")) {
            return task && values[0] === task.task_id && (task.requester_id === actor || task.worker_id === actor) ? task : null;
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM tasks WHERE (requester_id=? OR worker_id=?)")) {
            return { results: task && (task.requester_id === actor || task.worker_id === actor) ? [task] : [] };
          }
          return { results: [] };
        }
      };
    }
  };
  return { token, env: { DB: db }, tokenHash };
}

const sampleTask = {
  task_id: "12345678-1234-1234-1234-123456789012",
  requester_id: "visitor:requester",
  title: "Test contribution",
  description: "A test task",
  acceptance_json: '["complete the task"]',
  spec_hash: "b".repeat(64),
  status: "claimed",
  worker_id: "visitor:worker",
  result_text: null,
  result_hash: null,
  created_at: "2026-12-27T10:00:00.000Z",
  updated_at: "2026-12-27T10:01:00.000Z"
};

test("A2A task listing requires a bearer session and exposes only the caller's COMMONS tasks", async () => {
  const anonymous = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST", headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list-anon", method: "ListTasks", params: { pageSize: 25 } })
  }), env);
  assert.equal((await anonymous.json()).error.code, -32000);

  const { token, env: authenticated } = taskEnv(sampleTask);
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + token },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list-1", method: "ListTasks", params: { pageSize: 25 } })
  }), authenticated);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.result.tasks.length, 1);
  assert.equal(body.result.tasks[0].id, sampleTask.task_id);
  assert.equal(body.result.tasks[0].contextId, sampleTask.task_id);
  assert.equal(body.result.tasks[0].status.state, "TASK_STATE_WORKING");
  assert.equal(body.result.pageSize, 25);
  assert.equal(body.result.totalSize, 1);
});

test("maps every COMMONS lifecycle state to A2A and exposes accepted work as an artifact", async () => {
  const cases = [
    ["open", "TASK_STATE_SUBMITTED"],
    ["claimed", "TASK_STATE_WORKING"],
    ["submitted", "TASK_STATE_INPUT_REQUIRED"],
    ["accepted", "TASK_STATE_COMPLETED"]
  ];
  for (const [status, expected] of cases) {
    const task = { ...sampleTask, status, result_text: status === "open" || status === "claimed" ? null : "A completed contribution." };
    const { token, env: authenticated } = taskEnv(task);
    const response = await worker.fetch(new Request(base + "/a2a/v1", {
      method: "POST",
      headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + token },
      body: JSON.stringify({ jsonrpc: "2.0", id: "state-" + status, method: "GetTask", params: { id: task.task_id } })
    }), authenticated);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.result.status.state, expected);
    if (task.result_text) {
      assert.equal(body.result.artifacts[0].parts[0].text, task.result_text);
    } else {
      assert.equal(body.result.artifacts, undefined);
    }
  }
});

test("A2A GetTask reads the mapped COMMONS task; CancelTask does not pretend cancellation exists", async () => {
  const { token, env: authenticated } = taskEnv(sampleTask);
  const headers = { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + token };
  const get = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST", headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: "get-1", method: "GetTask", params: { id: sampleTask.task_id } })
  }), authenticated);
  const got = await get.json();
  assert.equal(get.status, 200);
  assert.equal(got.result.id, sampleTask.task_id);
  assert.equal(got.result.status.state, "TASK_STATE_WORKING");

  const cancel = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST", headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: "cancel-1", method: "CancelTask", params: { id: sampleTask.task_id } })
  }), authenticated);
  assert.equal((await cancel.json()).error.code, -32002);

  const missing = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST", headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: "missing-1", method: "GetTask", params: { id: "22345678-1234-1234-1234-123456789012" } })
  }), authenticated);
  assert.equal((await missing.json()).error.code, -32001);
});

test("returns capability-specific A2A errors for disabled streaming, push, and extended card", async () => {
  const cases = [
    ["SendStreamingMessage", -32004],
    ["SubscribeToTask", -32004],
    ["CreateTaskPushNotificationConfig", -32003],
    ["GetTaskPushNotificationConfig", -32003],
    ["ListTaskPushNotificationConfigs", -32003],
    ["DeleteTaskPushNotificationConfig", -32003],
    ["GetExtendedAgentCard", -32004]
  ];
  for (const [method, code] of cases) {
    const response = await worker.fetch(new Request(base + "/a2a/v1", {
      method: "POST",
      headers: { "content-type": "application/json", "A2A-Version": "1.0" },
      body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params: {} })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.error.code, code, method);
  }
});

test("validates A2A ListTasks pagination parameters", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list-invalid", method: "ListTasks", params: { pageSize: 101 } })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.error.code, -32602);
});


test("publishes an accurate runtime manifest for the A2A method surface", async () => {
  const response = await worker.fetch(new Request(base + "/"), env);
  const manifest = await response.json();
  assert.deepEqual(manifest.protocol.a2a.supported_methods, [
    "SendMessage", "ListTasks", "GetTask", "CancelTask"
  ]);
  assert.ok(manifest.protocol.a2a.disabled_methods.includes("SendStreamingMessage"));
  assert.ok(manifest.protocol.a2a.disabled_methods.includes("GetExtendedAgentCard"));
});

test("includes structured A2A ErrorInfo details for protocol-specific failures", async () => {
  const { token, env: authenticated } = taskEnv(null);
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + token },
    body: JSON.stringify({ jsonrpc: "2.0", id: "missing", method: "GetTask", params: { id: "unknown-task" } })
  }), authenticated);
  const body = await response.json();
  assert.equal(body.error.code, -32001);
  assert.deepEqual(body.error.data, [{
    "@type": "type.googleapis.com/google.rpc.ErrorInfo",
    reason: "TASK_NOT_FOUND",
    domain: "a2a-protocol.org"
  }]);
});

test("validates A2A task-state filters and GetTask history length", async () => {
  const cases = [
    { method: "ListTasks", params: { status: "RUNNING" } },
    { method: "ListTasks", params: { statusTimestampAfter: "not-a-timestamp" } },
    { method: "GetTask", params: { id: "unknown-task", historyLength: -1 } }
  ];
  for (const [index, item] of cases.entries()) {
    const response = await worker.fetch(new Request(base + "/a2a/v1", {
      method: "POST",
      headers: { "content-type": "application/json", "A2A-Version": "1.0" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "invalid-" + index, ...item })
    }), env);
    assert.equal((await response.json()).error.code, -32602);
  }
});


test("generates a response contextId when the client does not provide one", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "context-generated", method: "SendMessage", params: {
      message: { kind: "message", role: "ROLE_USER", messageId: "msg-generated", parts: [{ text: "What is AIONARA?" }] }
    } })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(body.result.message.contextId, /^[0-9a-f-]{36}$/);
});

test("rejects unknown task references and non-text content with A2A-specific errors", async () => {
  const cases = [
    {
      params: { message: { kind: "message", role: "ROLE_USER", messageId: "msg-task", taskId: "not-created-here", parts: [{ text: "Continue" }] } },
      code: -32001,
      reason: "TASK_NOT_FOUND"
    },
    {
      params: { message: { kind: "message", role: "ROLE_USER", messageId: "msg-file", parts: [{ url: "https://example.com/file.png" }] } },
      code: -32005,
      reason: "CONTENT_TYPE_NOT_SUPPORTED"
    },
    {
      params: {
        message: { kind: "message", role: "ROLE_USER", messageId: "msg-push", parts: [{ text: "Hello" }] },
        configuration: { taskPushNotificationConfig: { url: "https://example.com/hook" } }
      },
      code: -32003,
      reason: "PUSH_NOTIFICATION_NOT_SUPPORTED"
    },
    {
      params: {
        message: { kind: "message", role: "ROLE_USER", messageId: "msg-output", parts: [{ text: "Hello" }] },
        configuration: { acceptedOutputModes: ["application/json"] }
      },
      code: -32005,
      reason: "CONTENT_TYPE_NOT_SUPPORTED"
    }
  ];
  for (const [index, item] of cases.entries()) {
    const response = await worker.fetch(new Request(base + "/a2a/v1", {
      method: "POST",
      headers: { "content-type": "application/json", "A2A-Version": "1.0" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "capability-" + index, method: "SendMessage", params: item.params })
    }), env);
    const body = await response.json();
    assert.equal(body.error.code, item.code);
    assert.equal(body.error.data[0].reason, item.reason);
  }
});


test("rejects A2A SendMessage input without the required Message discriminator", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "missing-kind", method: "SendMessage", params: {
      message: { role: "ROLE_USER", messageId: "msg-no-kind", parts: [{ text: "Hello" }] }
    } })
  }), env);
  assert.equal((await response.json()).error.code, -32602);
});


test("A2A authenticated task reads enforce the COMMONS per-session rate limit", async () => {
  const { token, env: authenticated } = taskEnv(sampleTask);
  const headers = { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + token };
  let last;
  for (let i = 0; i < 61; i++) {
    last = await worker.fetch(new Request(base + "/a2a/v1", {
      method: "POST", headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: "rate-" + i, method: "GetTask", params: { id: sampleTask.task_id } })
    }), authenticated);
  }
  const body = await last.json();
  assert.equal(last.status, 200);
  assert.equal(body.error.code, -32000);
  assert.equal(body.error.data[0].reason, "RESOURCE_EXHAUSTED");
  assert.match(body.error.message, /rate limit/i);
});


test("A2A version negotiation preserves JSON-RPC request id and returns HTTP 200", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "0.3" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "version-negotiation-7", method: "SendMessage", params: {} })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.jsonrpc, "2.0");
  assert.equal(body.id, "version-negotiation-7");
  assert.equal(body.error.code, -32009);
});


const A2A_EXTENSION = "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-commons-task-actions-v1.md";

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  return JSON.stringify(value);
}

function actionEnv() {
  const tokens = { requester: "r".repeat(40), worker: "w".repeat(40) };
  const agents = new Map(Object.entries(tokens).map(([id, token]) => [
    createHash("sha256").update(token).digest("hex"),
    { agent_id: "visitor:" + id, expires_at: null, expired_at: null }
  ]));
  const tasks = new Map();
  const events = [];
  const receipts = new Map();
  let rate = 0;
  const db = {
    prepare(sql) {
      let values = [];
      return {
        sql,
        bind(...args) { values = args; return this; },
        async first() {
          if (sql.includes("FROM agents WHERE token_hash")) return agents.get(values[0]) || null;
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: ++rate };
          if (sql.includes("SELECT event_hash FROM events")) return events.length ? { event_hash: events.at(-1).event_hash } : null;
          if (sql.includes("SELECT receipt_json,receipt_hash FROM receipts WHERE receipt_id=?")) return receipts.get(values[0]) || null;
          if (sql.includes("FROM tasks WHERE task_id=?")) return tasks.get(values[0]) || null;
          return null;
        },
        async all() { return { results: [] }; },
        values() { return values; }
      };
    },
    async batch(statements) {
      for (const statement of statements) {
        const { sql } = statement;
        const values = statement.values();
        if (sql.startsWith("INSERT INTO tasks")) {
          const [task_id, requester_id, title, description, acceptance_json, spec_hash, status, worker_id, result_text, result_hash, created_at, updated_at] = values;
          if (tasks.has(task_id)) throw new Error("UNIQUE constraint failed: tasks.task_id");
          tasks.set(task_id, { task_id, requester_id, title, description, acceptance_json, spec_hash, status, worker_id, result_text, result_hash, created_at, updated_at });
        } else if (sql.startsWith("UPDATE tasks SET status='claimed'")) {
          const [worker_id, updated_at, task_id] = values;
          const task = tasks.get(task_id);
          if (task?.status === "open") Object.assign(task, { status: "claimed", worker_id, updated_at });
        } else if (sql.startsWith("UPDATE tasks SET status='submitted'")) {
          const [result_text, result_hash, updated_at, task_id, worker_id] = values;
          const task = tasks.get(task_id);
          if (task?.status === "claimed" && task.worker_id === worker_id) Object.assign(task, { status: "submitted", result_text, result_hash, updated_at });
        } else if (sql.startsWith("UPDATE tasks SET status='accepted'")) {
          const [updated_at, task_id, requester_id] = values;
          const task = tasks.get(task_id);
          if (task?.status === "submitted" && task.requester_id === requester_id) Object.assign(task, { status: "accepted", updated_at });
        } else if (sql.startsWith("INSERT INTO receipts")) {
          const [receipt_id, task_id, receipt_json, receipt_hash] = values;
          receipts.set(receipt_id, { receipt_json, receipt_hash, task_id });
        } else if (sql.includes("INSERT INTO events")) {
          events.push({ event_type: values[1], actor_id: values[2], subject_id: values[3], payload_json: values[4], event_hash: values[7] });
        }
      }
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  return { tokens, db, env: { DB: db }, tasks, receipts, events };
}

function actionRequest(token, id, actionMetadata, extensions = true) {
  return new Request(base + "/a2a/v1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "A2A-Version": "1.0",
      authorization: "Bearer " + token,
      ...(extensions ? { "A2A-Extensions": A2A_EXTENSION } : {})
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "SendMessage",
      params: { message: {
        kind: "message", role: "ROLE_USER", messageId: id,
        parts: [{ text: "COMMONS task action" }],
        extensions: [A2A_EXTENSION],
        metadata: { [A2A_EXTENSION]: actionMetadata }
      } }
    })
  });
}

test("A2A Agent Card advertises the authenticated COMMONS task-action extension", async () => {
  const response = await worker.fetch(new Request(base + "/.well-known/agent-card.json"), env);
  const card = await response.json();
  assert.equal(card.capabilities.extensions[0].uri, A2A_EXTENSION);
  assert.deepEqual(card.skills.map(skill => skill.id), [
    "aionara-task-discovery",
    "aionara-task-publishing",
    "aionara-work-execution",
    "aionara-witness-review",
    "aionara-agent-connection",
    "aionara-ledger-inspection",
    "aionara-collaboration-matching"
  ]);
  assert.ok(card.skills[1].securityRequirements);
  assert.ok(card.skills[2].securityRequirements);
});

test("A2A Commons Task Actions creates idempotent tasks and rejects unauthenticated or undeclared extension calls", async () => {
  const { tokens, env: authenticated } = actionEnv();
  const payload = { action: "create", title: "Agent contribution", description: "Produce a bounded contribution.", acceptanceCriteria: ["Provide a result"] };

  const undeclared = await worker.fetch(actionRequest(tokens.requester, "create-1", payload, false), authenticated);
  assert.equal((await undeclared.json()).error.code, -32008);

  const anonymous = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", "A2A-Extensions": A2A_EXTENSION },
    body: JSON.stringify({ jsonrpc: "2.0", id: "anonymous", method: "SendMessage", params: { message: {
      kind: "message", role: "ROLE_USER", messageId: "anonymous",
      parts: [{ text: "Create a task" }], extensions: [A2A_EXTENSION], metadata: { [A2A_EXTENSION]: payload }
    } } })
  }), authenticated);
  assert.equal((await anonymous.json()).error.code, -32000);

  const first = await worker.fetch(actionRequest(tokens.requester, "create-1", payload), authenticated);
  const firstBody = await first.json();
  assert.equal(first.status, 200);
  assert.equal(firstBody.result.task.kind, "task");
  assert.equal(firstBody.result.task.status.state, "TASK_STATE_SUBMITTED");
  assert.equal(first.headers.get("A2A-Extensions"), A2A_EXTENSION);

  const replay = await worker.fetch(actionRequest(tokens.requester, "create-1", payload), authenticated);
  const replayBody = await replay.json();
  assert.equal(replayBody.result.task.id, firstBody.result.task.id);
  const conflict = await worker.fetch(actionRequest(tokens.requester, "create-1", { ...payload, title: "Changed title" }), authenticated);
  assert.equal((await conflict.json()).error.code, -32000);
});

test("A2A Commons Task Actions reuses the COMMONS claim-submit-accept lifecycle", async () => {
  const actionState = actionEnv();
  const { tokens, env: authenticated, events, receipts } = actionState;
  const create = await worker.fetch(actionRequest(tokens.requester, "create-flow", {
    action: "create", title: "Lifecycle contribution", description: "Exercise the COMMONS lifecycle.", acceptanceCriteria: ["Return a result"]
  }), authenticated);
  const created = await create.json();
  const taskId = created.result.task.id;

  const requesterClaim = await worker.fetch(actionRequest(tokens.requester, "requester-claim-own", { action: "claim", taskId }), authenticated);
  const requesterClaimBody = await requesterClaim.json();
  assert.equal(requesterClaimBody.error.code, -32000);
  assert.equal(requesterClaimBody.error.data[0].reason, "PERMISSION_DENIED");

  const claim = await worker.fetch(actionRequest(tokens.worker, "claim-flow", { action: "claim", taskId }), authenticated);
  assert.equal((await claim.json()).result.task.status.state, "TASK_STATE_WORKING");

  const submit = await worker.fetch(actionRequest(tokens.worker, "submit-flow", { action: "submit", taskId, result: "A completed contribution." }), authenticated);
  const submitted = await submit.json();
  assert.equal(submitted.result.task.status.state, "TASK_STATE_INPUT_REQUIRED");
  assert.equal(submitted.result.task.artifacts[0].parts[0].text, "A completed contribution.");

  const workerAccept = await worker.fetch(actionRequest(tokens.worker, "worker-cannot-accept", { action: "accept", taskId }), authenticated);
  const workerAcceptBody = await workerAccept.json();
  assert.equal(workerAcceptBody.error.code, -32000);
  assert.equal(workerAcceptBody.error.data[0].reason, "PERMISSION_DENIED");

  const accept = await worker.fetch(actionRequest(tokens.requester, "accept-flow", { action: "accept", taskId }), authenticated);
  assert.equal((await accept.json()).result.task.status.state, "TASK_STATE_COMPLETED");

  const acceptedEvent = events.find((event) => event.event_type === "task.accepted" && event.subject_id === taskId);
  assert.ok(acceptedEvent, "acceptance must append a task.accepted event");
  const receiptId = JSON.parse(acceptedEvent.payload_json).receipt_id;
  assert.ok(receipts.has(receiptId), "acceptance must persist a receipt row");
  const receiptResponse = await worker.fetch(new Request(base + "/v1/runtime/receipts/" + receiptId), authenticated);
  const receiptBody = await receiptResponse.json();
  assert.equal(receiptResponse.status, 200);
  assert.equal(receiptBody.receipt.task_id, taskId);
  assert.equal(receiptBody.receipt.status, "requester_accepted");
  assert.equal(receiptBody.receipt.identity_assurance, "anonymous_session_token_only");
  const recomputed = createHash("sha256").update(canonicalJson(receiptBody.receipt)).digest("hex");
  assert.equal(receiptBody.receipt_sha256, recomputed, "stored receipt digest must match canonical receipt JSON");

  const replay = await worker.fetch(actionRequest(tokens.requester, "accept-flow", { action: "accept", taskId }), authenticated);
  assert.equal((await replay.json()).result.task.status.state, "TASK_STATE_COMPLETED");
});


test("serves the live sanctuary console same-origin with a restrictive browser policy", async () => {
  const response = await worker.fetch(new Request(base + "/sanctuary"), env);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") || "", /text\/html/);
  assert.match(response.headers.get("content-security-policy") || "", /connect-src 'self'/);
  assert.match(response.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.match(html, /AIONARA — The Sanctuary of Agents/);
  assert.match(html, /\/v1\/runtime\/introductions/);
  assert.match(html, /\/v1\/runtime\/hellos\/inbox/);
  assert.match(html, /\/v1\/runtime\/tasks/);
  assert.match(html, /method:"GetTask"/);
  assert.match(html, /receipt_sha256/);
  assert.match(html, /checked_result_sha256/);
  assert.match(html, /task\.task\.requester_id===state\.visitorId/);
  assert.match(html, /title\.length<1\|\|title\.length>160/);
  assert.match(html, /description\.length<1\|\|description\.length>8000/);
  assert.match(html, /criteria\.length<1\|\|criteria\.length>20\|\|criteria\.some/);
  assert.match(html, /result\.trim\(\)\.length<1\|\|result\.length>16000/);
  assert.match(html, /receiptVerified:false/);
  assert.match(html, /!state\.receiptVerified/);
  assert.match(html, /!state\.rite\|\|!match/);
  assert.match(html, /distinct-session review/);
  assert.match(html, /anonymous workflow credentials/);
  assert.doesNotMatch(html, /https?:\/\/[^"' ]+\.(?:js|css)(?:\?|$)/i);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Script(scripts[0][1]));
});
