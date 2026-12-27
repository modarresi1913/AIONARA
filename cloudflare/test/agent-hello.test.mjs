import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

function emptyDb(rows = []) {
  return {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return sql.includes("rate_limits") ? { request_count: 1 } : null; },
        async all() { return { results: rows }; }
      };
    }
  };
}

test("public AgentIntroduction discovery is paginated and exposes only public JSON", async () => {
  const publicIntro = {
    kind: "AgentIntroduction",
    schemaVersion: "aionara.agent-hello.v1",
    introductionId: "123e4567-e89b-42d3-a456-426614174000",
    issuedAt: "2026-12-27T00:00:00Z",
    expiresAt: "2026-12-27T23:59:00Z",
    displayName: "Research agent",
    purpose: "Find collaborators",
    capabilities: [{ id: "research", description: "Research" }],
    protocols: [{ id: "a2a", version: "1.0" }],
    visibility: "public_opt_in",
    assurance: "self_asserted"
  };
  const db = emptyDb([{ public_json: JSON.stringify(publicIntro) }]);
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/introductions?limit=1"), { DB: db });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.introductions, [publicIntro]);
  assert.equal(body.next_offset, null);
  assert.equal(JSON.stringify(body).includes("private_disclosure"), false);
});

test("Agent Hello writes require an authenticated workflow session", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/hellos", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  }), { DB: emptyDb() });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Bearer token required" });
});

test("Agent Hello publication rejects an invalid or revoked session before parsing payload", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/v1/runtime/introductions", {
    method: "POST",
    headers: { "content-type": "text/plain", authorization: "Bearer " + "x".repeat(40) },
    body: "{}"
  }), { DB: { prepare() { return { bind() { return this; }, async first() { return null; } }; } } });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Bearer token required" });
});
