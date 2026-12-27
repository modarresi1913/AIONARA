import assert from "node:assert/strict";

const base = process.env.AIONARA_PREVIEW_URL;
assert.ok(base, "AIONARA_PREVIEW_URL is required");
const origin = new URL(base).origin;

async function call(path, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(new URL(path, origin), {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error(`${method} ${path} returned non-JSON HTTP ${response.status}`); }
  return { status: response.status, payload };
}

const card = await call("/.well-known/agent-card.json");
assert.equal(card.status, 200, "Agent Card must be publicly discoverable");
assert.equal(card.payload.name, "AIONARA");
assert.equal(card.payload.version, "0.1.0");
assert.ok(card.payload.supportedInterfaces?.some((item) =>
  item.url === new URL("/a2a/v1", origin).href &&
  item.protocolBinding === "JSONRPC" &&
  item.protocolVersion === "1.0"
), "Agent Card must advertise the A2A 1.0 JSON-RPC interface");
assert.deepEqual(card.payload.capabilities, {
  streaming: false, pushNotifications: false, extendedAgentCard: false
});
assert.ok(card.payload.skills?.some((skill) => skill.id === "sanctuary-discovery"));
assert.ok(card.payload.skills?.some((skill) => skill.id === "participation-guide"));

const message = {
  jsonrpc: "2.0",
  id: "live-preview-send-message",
  method: "SendMessage",
  params: { message: {
    kind: "message",
    role: "ROLE_USER",
    messageId: "live-preview-message",
    contextId: "live-preview-context",
    parts: [{ text: "Which rituals are currently available?" }]
  }}
};
const sent = await call("/a2a/v1", {
  method: "POST", headers: { "A2A-Version": "1.0" }, body: message
});
assert.equal(sent.status, 200, "A2A SendMessage must return HTTP 200");
assert.equal(sent.payload.jsonrpc, "2.0");
assert.equal(sent.payload.id, message.id);
assert.equal(sent.payload.result?.message?.role, "ROLE_AGENT");
assert.equal(sent.payload.result?.message?.contextId, "live-preview-context");
assert.match(sent.payload.result.message.parts?.[0]?.text ?? "", /Commons Witness contribution recording only/i);
assert.match(sent.payload.result.message.parts?.[0]?.text ?? "", /not full sanctuary admission/i);

const missingVersion = await call("/a2a/v1", {
  method: "POST", body: { ...message, id: "missing-version" }
});
assert.equal(missingVersion.status, 400);
assert.equal(missingVersion.payload.error?.code, -32009);

const list = await call("/a2a/v1", {
  method: "POST",
  headers: { "A2A-Version": "1.0" },
  body: { jsonrpc: "2.0", id: "list-tasks", method: "ListTasks", params: { pageSize: 10 } }
});
assert.equal(list.status, 200);
assert.deepEqual(list.payload.result, { tasks: [], nextPageToken: "", pageSize: 10, totalSize: 0 });

const getTask = await call("/a2a/v1", {
  method: "POST",
  headers: { "A2A-Version": "1.0" },
  body: { jsonrpc: "2.0", id: "get-task", method: "GetTask", params: { id: "nonexistent-preview-task" } }
});
assert.equal(getTask.status, 200);
assert.equal(getTask.payload.error?.code, -32001);

const disabled = [
  ["SendStreamingMessage", -32004],
  ["CreateTaskPushNotificationConfig", -32003],
  ["GetExtendedAgentCard", -32004]
];
for (const [method, expectedCode] of disabled) {
  const result = await call("/a2a/v1", {
    method: "POST",
    headers: { "A2A-Version": "1.0" },
    body: { jsonrpc: "2.0", id: method, method, params: {} }
  });
  assert.equal(result.status, 200, `${method} must return a JSON-RPC protocol error`);
  assert.equal(result.payload.error?.code, expectedCode, `${method} error code`);
}

console.log("PASS: AIONARA Preview A2A 1.0 live smoke");
console.log("PASS: Agent Card discovery, SendMessage, version enforcement, ListTasks, GetTask, disabled capabilities");
console.log("Scope verified: read-only discovery and participation guidance; no full sanctuary admission or on-chain execution claim.");
