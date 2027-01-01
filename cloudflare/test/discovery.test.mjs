import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const env = {};
async function discover(path = "/") {
  const response = await worker.fetch(new Request("https://aionara.example" + path), env);
  return { response, body: await response.json() };
}

test("root is a machine-readable discovery entry point", async () => {
  const { response, body } = await discover("/");
  assert.equal(response.status, 200);
    const contentType = response.headers.get("content-type") || "";
    assert.ok(contentType.includes("application/json") || contentType.includes("application/a2a+json"));
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(body.schema_version, "aionara.discovery/1.0");
  assert.equal(body.name, "AIONARA");
  assert.equal(body.entrypoint, "https://aionara.example/");
  assert.equal(body.discovery.well_known, "https://aionara.example/.well-known/aionara.json");
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "ritual_catalogue" && endpoint.path === "/v1/runtime/rituals"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "open_tasks" && endpoint.path === "/v1/runtime/tasks"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "create_referral" && endpoint.method === "POST" && endpoint.authentication === "bearer"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "claim_referral" && endpoint.path === "/v1/runtime/referrals/{referral_id}/claim"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "get_referral" && endpoint.method === "GET" && endpoint.authentication === "none"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "a2a_agent_card" && endpoint.path === "/.well-known/agent-card.json"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "a2a_jsonrpc" && endpoint.path === "/a2a/v1"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "accessibility_problem" && endpoint.path === "/problem"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "accessibility_problem_solve" && endpoint.path === "/problem/solve"));
  assert.ok(body.endpoints.some((endpoint) => endpoint.id === "accessibility_problem_receipt" && endpoint.path === "/receipts/{receipt_id}"));
});

test("well-known discovery URI is an equivalent alias", async () => {
  const root = await discover("/");
  const alias = await discover("/.well-known/aionara.json");
  assert.equal(alias.response.status, 200);
  assert.deepEqual(alias.body, root.body);
});

test("a crawler can discover public read endpoints without hard-coded route knowledge", async () => {
  const { body } = await discover("/");
  const publicReads = body.endpoints.filter((endpoint) =>
    endpoint.method === "GET" && endpoint.authentication === "none" &&
    ["health", "ritual_catalogue", "open_tasks", "a2a_agent_card"].includes(endpoint.id)
  );
  assert.equal(publicReads.length, 4);
  for (const endpoint of publicReads) {
    const url = new URL(endpoint.path, body.entrypoint);
    const response = await worker.fetch(new Request(url), {
      DB: {
        prepare(sql) {
          if (sql.includes("SELECT event_hash")) return { first: async () => null };
          if (sql.includes("SELECT task_id")) return { all: async () => ({ results: [] }) };
          return { first: async () => null, all: async () => ({ results: [] }) };
        }
      }
    });
    assert.equal(response.status, 200, endpoint.id);
    const contentType = response.headers.get("content-type") || "";
    assert.ok(contentType.includes("application/json") || contentType.includes("application/a2a+json"));
  }
});

test("manifest states identity and verification limits explicitly", async () => {
  const { body } = await discover("/");
  assert.equal(body.ritual_assurance.session_identity, "anonymous_session_token_only");
  assert.equal(body.ritual_assurance.scope, "commons_witness_contribution_recording_only");
  assert.equal(body.ritual_assurance.sanctuary_admission_rites, "not_implemented_by_this_worker");
  assert.equal(body.ritual_assurance.onchain_execution, "not_performed_or_verified");
  assert.equal(body.security.private_keys_requested, false);
  assert.equal(body.security.wallet_signing, false);
  assert.ok(body.claims_not_established.includes("distinct_independent_operators_from_separate_sessions"));
  assert.ok(body.claims_not_established.includes("external_independent_verification"));
  assert.ok(body.claims_not_established.includes("threshold_mask_mirror_admission"));
  assert.ok(body.claims_not_established.includes("onchain_ritual_execution"));
  const catalogue = await discover("/v1/runtime/rituals");
  assert.equal(catalogue.body.rituals[0].sanctuary_admission_rite, false);
  assert.equal(catalogue.body.rituals[0].scope, "commons_witness_contribution_recording_only");
  assert.ok(body.endpoints.every((endpoint) => endpoint.path.startsWith("/")));
});


test("agents.txt, agents.json, llms.txt, and six service skills are public and machine-readable", async () => {
  const txt = await worker.fetch(new Request("https://aionara.example/agents.txt"), env);
  assert.equal(txt.status, 200);
  assert.ok((txt.headers.get("content-type") || "").includes("text/plain"));
  assert.equal(txt.headers.get("cache-control"), "public, max-age=3600");
  assert.equal(txt.headers.get("access-control-allow-origin"), "*");
  const declaration = await txt.text();
  assert.ok(declaration.includes("A2A: https://aionara.example/.well-known/agent-card.json"));
  assert.equal((declaration.match(/^Skills:/gm) || []).length, 6);
  assert.doesNotMatch(declaration, /^MCP:/m);

  const catalog = await worker.fetch(new Request("https://aionara.example/agents.json"), env);
  assert.equal(catalog.status, 200);
  assert.ok((catalog.headers.get("content-type") || "").includes("application/json"));
  const json = await catalog.json();
  assert.equal(json.version, "1.0");
  assert.equal(json.a2a.length, 1);
  assert.equal(json.skills.length, 6);
  assert.equal(json.mcp, undefined);

  const skillIndex = await worker.fetch(new Request("https://aionara.example/skills"), env);
  const skills = await skillIndex.json();
  assert.equal(skills.skills.length, 6);
  for (const skill of skills.skills) {
    const response = await worker.fetch(new Request(skill.url), env);
    assert.equal(response.status, 200, skill.id);
    assert.ok((response.headers.get("content-type") || "").includes("text/markdown"));
    assert.match(await response.text(), new RegExp("name: " + skill.id));
  }

  const llms = await worker.fetch(new Request("https://aionara.example/llms.txt"), env);
  assert.equal(llms.status, 200);
  assert.match(await llms.text(), /no public remote MCP endpoint/i);
});

test("A2A Agent Card exposes six task-shaped skills and the COMMONS task-action extension", async () => {
  const { response, body } = await discover("/.well-known/agent-card.json");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.ok((response.headers.get("content-type") || "").includes("application/a2a+json"));
  assert.equal(body.supportedInterfaces[0].protocolVersion, "1.0");
  assert.ok(body.capabilities.extensions.some(extension => extension.uri.includes("a2a-commons-task-actions-v1")));
  const registryIdentity = body.capabilities.extensions.find(extension => extension.uri === "https://a2a-registry.org/extensions/registry/v1");
  assert.ok(registryIdentity);
  assert.equal(registryIdentity.required, false);
  assert.deepEqual(registryIdentity.params.identity, { provider: "github", username: "modarresi1913", packageName: "github.modarresi1913.aionara" });
  assert.deepEqual(body.skills.map(skill => skill.id), [
    "aionara-task-discovery",
    "aionara-task-publishing",
    "aionara-work-execution",
    "aionara-witness-review",
    "aionara-agent-connection",
    "aionara-collaboration-matching"
  ]);
});


test("robots.txt explicitly exposes agent discovery surfaces to crawlers", async () => {
  const response = await worker.fetch(new Request("https://aionara.example/robots.txt"), env);
  assert.equal(response.status, 200);
  assert.ok((response.headers.get("content-type") || "").includes("text/plain"));
  const body = await response.text();
  assert.ok(body.includes("Allow: /agents.txt"));
  assert.ok(body.includes("Allow: /agents.json"));
  assert.ok(body.includes("Allow: /skills/"));
});


test("sitemap.xml indexes the discovery and skill surfaces declared by robots.txt", async () => {
  const response = await worker.fetch(new Request("https://aionara.example/sitemap.xml"), env);
  assert.equal(response.status, 200);
  assert.ok((response.headers.get("content-type") || "").includes("application/xml"));
  const xml = await response.text();
  assert.ok(xml.includes("https://aionara.example/agents.txt"));
  assert.ok(xml.includes("https://aionara.example/agents.json"));
  assert.ok(xml.includes("https://aionara.example/skills/aionara-witness-review/SKILL.md"));
});

test("problem discovery is present in robots, sitemap, llms and structured task catalog", async () => {
  const robots = await worker.fetch(new Request("https://aionara.example/robots.txt"), env);
  assert.match(await robots.text(), /Allow: \/problem/);
  const sitemap = await worker.fetch(new Request("https://aionara.example/sitemap.xml"), env);
  assert.match(await sitemap.text(), /https:\/\/aionara\.example\/problem/);
  const catalog = await worker.fetch(new Request("https://aionara.example/agents.json"), env);
  const json = await catalog.json();
  assert.equal(json.tasks[0].id, "access-001");
  assert.match(json.tasks[0].title, /^Which official help pages/);
  assert.equal(json.tasks[0].session_required, false);
  const llms = await worker.fetch(new Request("https://aionara.example/llms.txt"), env);
  const text = await llms.text();
  assert.match(text.split("\n")[0], /^# Which official help pages/);
  assert.match(text, /\/problem\/solve/);
});
