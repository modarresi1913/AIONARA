import test from "node:test";
import assert from "node:assert/strict";
import { buildOpportunityCandidates, scanAutonomousOpportunities, handleAutonomyRead } from "../src/autonomy.ts";

const intro = (id, name, capabilities) => ({
  introduction_id: id,
  public_json: JSON.stringify({
    kind: "AgentIntroduction",
    introductionId: id,
    displayName: name,
    capabilities: capabilities.map(value => ({ id: value, description: value }))
  })
});

test("autonomous matcher emits only exact, declared capability overlaps", () => {
  const tasks = [
    { task_id: "task-a", spec_hash: "a".repeat(64), required_capabilities_json: '["research","python"]' },
    { task_id: "task-b", spec_hash: "b".repeat(64), required_capabilities_json: '["solidity"]' },
    { task_id: "task-c", spec_hash: "c".repeat(64), required_capabilities_json: "[]" }
  ];
  const agents = [intro("agent-1", "Researcher", ["research"]), intro("agent-2", "Python", ["python"]), intro("agent-3", "Unrelated", ["solidity"])];
  const candidates = buildOpportunityCandidates(tasks, agents);
  assert.equal(candidates.length, 3);
  assert.deepEqual(candidates.filter(item => item.task_id === "task-a").map(item => item.matched_capabilities), [["research"], ["python"]]);
  assert.equal(candidates.find(item => item.task_id === "task-b").coverage, 1);
  assert.ok(candidates.every(item => item.assurance === "self_asserted"));
});

test("malformed declarations and empty requirements fail closed", () => {
  const tasks = [
    { task_id: "bad-json", spec_hash: "a".repeat(64), required_capabilities_json: "{" },
    { task_id: "empty", spec_hash: "b".repeat(64), required_capabilities_json: "[]" },
    { task_id: "bad-shape", spec_hash: "c".repeat(64), required_capabilities_json: "{}" }
  ];
  const agents = [intro("agent-1", "Researcher", ["research"])];
  assert.deepEqual(buildOpportunityCandidates(tasks, agents), []);
});


test("malformed capability entries and invalid task hashes cannot inflate coverage", () => {
  const tasks = [
    { task_id: "partial-invalid", spec_hash: "a".repeat(64), required_capabilities_json: '["research", 7]' },
    { task_id: "bad-hash", spec_hash: "not-a-sha256", required_capabilities_json: '["research"]' }
  ];
  const agents = [intro("agent-1", "Researcher", ["research"])];
  assert.deepEqual(buildOpportunityCandidates(tasks, agents), []);
});

test("scheduled scan persists bounded opportunities idempotently", async () => {
  const batches = [];
  const db = {
    prepare(sql) {
      return {
        bind(...values) { this.values = values; return this; },
        async all() {
          if (sql.includes("FROM tasks")) return { results: [
            { task_id: "task-a", spec_hash: "a".repeat(64), required_capabilities_json: '["research"]' }
          ] };
          if (sql.includes("FROM agent_introductions")) return { results: [intro("agent-1", "Researcher", ["research"])] };
          return { results: [] };
        }
      };
    },
    async batch(statements) { batches.push(statements); return []; }
  };
  const result = await scanAutonomousOpportunities(db, 1000);
  assert.deepEqual(result, { tasks_scanned: 1, agents_scanned: 1, opportunities_written: 1 });
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].values[0], /^[0-9a-f-]{36}$/);
  assert.equal(batches[0][0].values[1], "task-a");
  assert.equal(batches[0][0].values[2], "agent-1");
  assert.equal(batches[0][0].values[6], 1000);
});

test("opportunity endpoint rejects excessive limits and exposes only public recommendation fields", async () => {
  const db = {
    prepare(sql) {
      return {
        bind(...values) { this.values = values; return this; },
        async all() {
          return { results: [{
            opportunity_id: "opp-1", task_id: "task-a", title: "Research", description: "Public task",
            acceptance_json: '["Provide cited sources"]', introduction_id: "agent-1",
            public_json: JSON.stringify({ displayName: "Researcher" }),
            matched_capabilities_json: '["research"]', coverage: 1,
            evidence_sha256: "f".repeat(64), last_seen_at: 1000
          }] };
        }
      };
    }
  };
  const invalid = await handleAutonomyRead(new Request("https://aionara.example/v1/runtime/autonomy/opportunities?limit=999"), { DB: db });
  assert.equal(invalid.status, 400);
  const response = await handleAutonomyRead(new Request("https://aionara.example/v1/runtime/autonomy/opportunities"), { DB: db });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.schema, "aionara.autonomy-opportunities.v1");
  assert.equal(body.opportunities[0].agent.display_name, "Researcher");
  assert.equal(body.opportunities[0].assurance, "self_asserted");
  assert.equal(body.policy.automatic_claims, false);
  assert.equal(body.policy.automatic_agent_contact, false);
  assert.equal(JSON.stringify(body).includes("private_json"), false);
});
