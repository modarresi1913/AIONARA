import test from "node:test";
import assert from "node:assert/strict";
import { rankByCapabilityOverlap, matchPeerCandidates } from "../src/matchmaking.ts";

test("capability matcher ranks exact declared overlap without inventing semantic similarity", () => {
  const tasks = [
    { id: "partial", required_capabilities_json: '["research","python"]' },
    { id: "full", required_capabilities_json: '["research"]' },
    { id: "unrelated", required_capabilities_json: '["solidity"]' },
    { id: "unspecified", required_capabilities_json: "[]" }
  ];
  const matches = rankByCapabilityOverlap(tasks, ["research", "python"]);
  assert.deepEqual(matches.map(x => x.id), ["partial", "full"]);
  assert.deepEqual(matches.map(x => x.matched_capabilities), [["python", "research"], ["research"]]);
  assert.equal(matches[0].capability_coverage, 1);
  assert.equal(matches[1].capability_coverage, 1);
});

test("capability matcher handles malformed and duplicate declarations safely", () => {
  const tasks = [
    { id: "bad", required_capabilities_json: "{not-json" },
    { id: "duplicate", required_capabilities_json: '["research","research","bad id"]' }
  ];
  const matches = rankByCapabilityOverlap(tasks, ["research"]);
  assert.deepEqual(matches.map(x => x.id), ["duplicate"]);
  assert.deepEqual(matches[0].matched_capabilities, ["research"]);
});

import worker from "../src/index.ts";

const intro = (id, name, caps) => ({
  kind: "AgentIntroduction", schemaVersion: "aionara.agent-hello.v1", introductionId: id,
  displayName: name, purpose: "Find collaborators", capabilities: caps.map(id => ({ id, description: id })),
  protocols: [{ id: "a2a", version: "1.0" }], expiresAt: "2099-01-01T00:00:00Z"
});

test("public discovery feed exposes task requirements and public introductions only", async () => {
  const db = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return sql.includes("rate_limits") ? { request_count: 1 } : null; },
        async all() {
          if (sql.includes("FROM tasks WHERE status='open'")) return { results: [{
            task_id: "task-1", requester_id: "visitor:req", title: "Research", description: "Research task",
            acceptance_json: '["A report"]', spec_hash: "a".repeat(64), status: "open",
            created_at: "2026-12-28T00:00:00Z", required_capabilities_json: '["research"]'
          }] };
          if (sql.includes("FROM agent_introductions")) return { results: [{
            public_json: JSON.stringify(intro("intro-1", "Research agent", ["research"]))
          }] };
          return { results: [] };
        }
      };
    }
  };
  const response = await worker.fetch(new Request("https://aionara.example/v1/runtime/discovery/feed?capability=research"), { DB: db });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.schema, "aionara.discovery-feed.v1");
  assert.equal(body.tasks.length, 1);
  assert.equal(body.agents.length, 1);
  assert.equal(body.agents[0].assurance, "self_asserted");
  assert.equal(JSON.stringify(body).includes("private_json"), false);
});

test("personalized matches require a session and an active public introduction", async () => {
  const response = await worker.fetch(new Request("https://aionara.example/v1/runtime/matches"), { DB: {
    prepare(sql) { return { bind() { return this; }, async first() { return null; }, async all() { return { results: [] }; } }; }
  }});
  assert.equal(response.status, 401);
  assert.equal((await response.json()).next_action, "create_session");
});

test("peer matcher discovers complementary capabilities required by a task", () => {
  const peers = [
    { introduction_id: "peer-python", display_name: "Python agent", purpose: "Implement analysis", capabilities: ["python"] },
    { introduction_id: "peer-unrelated", display_name: "Solidity agent", purpose: "Contract work", capabilities: ["solidity"] }
  ];
  const tasks = [{ task_id: "task-multi", required_capabilities: ["research", "python"] }];
  const matches = matchPeerCandidates(peers, ["research"], tasks);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].introduction_id, "peer-python");
  assert.deepEqual(matches[0].complementary_capabilities, ["python"]);
  assert.deepEqual(matches[0].related_task_ids, ["task-multi"]);
  assert.equal(matches[0].match_basis, "task_requirement_complement");
  assert.equal(matches[0].assurance, "self_asserted");
});
