import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyProbe, isAllowedProbeUrl, buildInventory } from "./discover-regional-ecosystems.mjs";

const config = JSON.parse(readFileSync(new URL("../config/regional-agent-ecosystems.json", import.meta.url), "utf8"));

test("regional sources preserve agent, framework, MCP catalog, and community distinctions", () => {
  const types = Object.fromEntries(config.sources.map(source => [source.id, source.sourceType]));
  assert.equal(types["kunlun-cn"], "agent_registry_candidate");
  assert.equal(types["openjiuwen-cn"], "agent_framework_and_protocol");
  assert.equal(types["asgard-tw"], "mcp_catalog");
  assert.equal(types["openclaw-asia-hk"], "builder_community");
  assert.equal(types["openbuilder-sg"], "builder_community");
});

test("registration and other non-GET endpoints are never probed", async () => {
  const calls = [];
  const inventory = await buildInventory(config, {
    probe: async (url, hosts) => { calls.push({ url, hosts }); return { status: 200, classification: "http_reachable" }; }
  });
  assert.equal(calls.some(x => x.url.includes("register.php")), false);
  assert.equal(calls.some(x => x.url.endsWith("/mcp")), true);
  assert.equal(inventory.assurance, "bounded_public_https_get_only_no_registration_no_messages_no_posts");
});

test("only explicit public HTTPS host allowlists are accepted", () => {
  assert.equal(isAllowedProbeUrl("https://example.org/agent-card.json", ["example.org"]), true);
  assert.equal(isAllowedProbeUrl("http://example.org/", ["example.org"]), false);
  assert.equal(isAllowedProbeUrl("https://example.org.evil.test/", ["example.org"]), false);
  assert.equal(isAllowedProbeUrl("https://user:pass@example.org/", ["example.org"]), false);
  assert.equal(isAllowedProbeUrl("https://127.0.0.1/", ["127.0.0.1"]), false);
});

test("HTTP outcomes are not promoted to protocol or collaboration claims", () => {
  assert.equal(classifyProbe(200), "http_reachable");
  assert.equal(classifyProbe(405), "route_reachable_method_not_allowed");
  assert.equal(classifyProbe(404), "route_not_found");
  assert.equal(classifyProbe(null, "timeout"), "probe_error");
});
