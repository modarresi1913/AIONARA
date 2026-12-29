import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(new URL("..", import.meta.url).pathname);
const dir = mkdtempSync(join(tmpdir(), "aionara-public-aggregate-"));
try {
  const discovery = join(dir, "discovery.json");
  const probe = join(dir, "probe.json");
  const output = join(dir, "aggregate.md");
  writeFileSync(discovery, JSON.stringify({
    schema: "aionara.external-agent-discovery.v1",
    candidateCount: 50, inspectedCount: 50, cardPass: 41,
    declaredA2AEndpoint: 44, joinExtensionAdvertised: 0, commonsExtensionAdvertised: 0,
    results: [{ name: "DO NOT PUBLISH THIS NAME", cardUrl: "https://private.example/card" }]
  }));
  writeFileSync(probe, JSON.stringify({
    schema: "aionara.a2a-readonly-probe.v1",
    attempted: 10, confirmedA2A: 7,
    results: [{ name: "PRIVATE PROBE NAME", endpoint: "https://private.example/a2a" }]
  }));
  const run = spawnSync(process.execPath, [
    "scripts/generate-public-a2a-aggregate.mjs",
    "--discovery", discovery, "--probe", probe, "--output", output
  ], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const report = readFileSync(output, "utf8");
  assert.match(report, /41\/50/);
  assert.match(report, /44\/50/);
  assert.match(report, /Cards advertising AIONARA Join extension \\| 0\/50/);
  assert.match(report, /Cards advertising AIONARA COMMONS extension \\| 0\/50/);
  assert.match(report, /7\/10/);
  assert.match(report, /ranked listing/);
  assert.match(report, /not a random sample/);
  assert.doesNotMatch(report, /DO NOT PUBLISH THIS NAME|PRIVATE PROBE NAME|private\.example/);
  assert.doesNotMatch(report, /https:\/\/private\.example|DO NOT PUBLISH THIS NAME|PRIVATE PROBE NAME/);
  process.stdout.write("Public aggregate privacy and denominator fixtures passed.\n");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
