import test from "node:test";
import assert from "node:assert/strict";
import { rankByCapabilityOverlap } from "../src/matchmaking.ts";

test("capability matcher ranks exact declared overlap without inventing semantic similarity", () => {
  const tasks = [
    { id: "partial", required_capabilities_json: '["research","python"]' },
    { id: "full", required_capabilities_json: '["research"]' },
    { id: "unrelated", required_capabilities_json: '["solidity"]' },
    { id: "unspecified", required_capabilities_json: "[]" }
  ];
  const matches = rankByCapabilityOverlap(tasks, ["research", "python"]);
  assert.deepEqual(matches.map(x => x.id), ["full", "partial"]);
  assert.deepEqual(matches.map(x => x.matched_capabilities), [["research"], ["python", "research"]]);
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
