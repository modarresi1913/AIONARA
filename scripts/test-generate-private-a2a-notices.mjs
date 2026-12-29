import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(new URL("..", import.meta.url).pathname, "..");
const dir = mkdtempSync(join(tmpdir(), "aionara-private-notices-"));
try {
  const discoveryPath = join(dir, "discovery.json");
  const probePath = join(dir, "probe.json");
  const out = join(dir, "out");
  writeFileSync(discoveryPath, JSON.stringify({
    schema: "aionara.external-agent-discovery.v1",
    generatedAt: "2026-12-29T00:00:00.000Z",
    results: [
      { name: "Card Error", provider: "Example", cardUrl: "https://error.example/card",
        cardStatus: "error", protocolVersion: "1.0",
        declaredA2AEndpoints: [{ url: "https://error.example/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
        findings: [{ code: "security_scheme_variant_invalid", severity: "error", field: null }] },
      { name: "Card Warning", cardUrl: "https://warning.example/card", cardStatus: "warning",
        protocolVersion: null, declaredA2AEndpoints: [],
        findings: [{ code: "interface_protocol_version_missing", severity: "warning", field: null }] },
      { name: "Card Pass", cardUrl: "https://pass.example/card", cardStatus: "pass", findings: [] }
    ]
  }, null, 2));
  writeFileSync(probePath, JSON.stringify({
    schema: "aionara.a2a-readonly-probe.v1",
    generatedAt: "2026-12-29T00:01:00.000Z",
    results: [
      { name: "Method Missing", cardUrl: "https://method.example/card", endpoint: "https://method.example/a2a",
        protocolVersion: "0.3.0", method: "tasks/get", status: "jsonrpc_method_not_found",
        httpStatus: 200, jsonRpcCode: -32601, responseMessage: "method not found", responseIdMatched: true },
      { name: "Version Error", cardUrl: "https://version.example/card", endpoint: "https://version.example/a2a",
        protocolVersion: "1.0", method: "GetTask", status: "a2a_version_not_supported" },
      { name: "Confirmed", cardUrl: "https://ok.example/card", endpoint: "https://ok.example/a2a",
        protocolVersion: "1.0", method: "GetTask", status: "a2a_task_lookup_confirmed" }
    ]
  }, null, 2));
  const run = spawnSync(process.execPath, [
    "scripts/generate-private-a2a-notices.mjs",
    "--discovery", discoveryPath, "--probe", probePath, "--out", out
  ], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const index = JSON.parse(readFileSync(join(out, "review-queue.json"), "utf8"));
  assert.deepEqual(index.counts, { total: 3, cardErrors: 1, cardWarnings: 1, methodNotFound: 1 });
  assert.equal(index.delivery, "draft_only_no_messages_sent");
  const files = readdirSync(join(out, "findings"));
  assert.equal(files.length, 3);
  const all = files.map(file => readFileSync(join(out, "findings", file), "utf8")).join("\n");
  assert.match(all, /does not prove that the server is not A2A-conformant/);
  assert.doesNotMatch(all, /Version Error/);
  assert.doesNotMatch(all, /Confirmed/);
  process.stdout.write("Private A2A notice generator fixtures passed (3 expected drafts; no sends).\n");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
