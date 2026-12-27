import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
  assert.match(card.securitySchemes.aionaraSessionBearer.httpAuthSecurityScheme.description, /ListTasks, GetTask, and the authenticated TaskNotCancelable response/);
  assert.equal(card.capabilities.pushNotifications, false);
  assert.equal(card.skills.length, 3);
  assert.deepEqual(card.skills[0].inputModes, ["text/plain"]);
  assert.deepEqual(card.skills[0].outputModes, ["text/plain"]);
  assert.ok(card.skills[0].examples.length > 0);
  assert.equal(card.skills[2].id, "commons-task-inspection");
  assert.deepEqual(card.skills[2].securityRequirements, [{ schemes: { aionaraSessionBearer: { list: [] } } }]);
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
