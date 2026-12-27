import test from "node:test";
import assert from "node:assert/strict";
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
  assert.equal(card.capabilities.pushNotifications, false);
  assert.equal(card.skills.length, 2);
  assert.deepEqual(card.skills[0].inputModes, ["text/plain"]);
  assert.deepEqual(card.skills[0].outputModes, ["text/plain"]);
  assert.ok(card.skills[0].examples.length > 0);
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
  const missingVersionBody = await missingVersion.json();
  assert.equal(missingVersion.status, 200, "JSON-RPC protocol errors must use HTTP 200");
  assert.equal(missingVersionBody.jsonrpc, "2.0");
  assert.equal(missingVersionBody.id, 6, "version negotiation errors must preserve the JSON-RPC request id");
  assert.equal(missingVersionBody.error.code, -32009);

  const malformedJson = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: "{invalid"
  }), env);
  assert.equal((await malformedJson.json()).error.code, -32700);
});


test("implements A2A task discovery with an honest empty task namespace", async () => {
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list-1", method: "ListTasks", params: { pageSize: 25 } })
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body, {
    jsonrpc: "2.0",
    id: "list-1",
    result: { tasks: [], nextPageToken: "", pageSize: 25, totalSize: 0 }
  });
});

test("returns A2A TaskNotFound for task reads and cancellation without leaking COMMONS task IDs", async () => {
  for (const method of ["GetTask", "CancelTask"]) {
    const response = await worker.fetch(new Request(base + "/a2a/v1", {
      method: "POST",
      headers: { "content-type": "application/json", "A2A-Version": "1.0" },
      body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params: { id: "unknown-task" } })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.error.code, -32001);
  }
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
  const response = await worker.fetch(new Request(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "missing", method: "GetTask", params: { id: "unknown-task" } })
  }), env);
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
