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
  assert.match(response.headers.get("content-type"), /application\/json/);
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
    assert.match(response.headers.get("content-type"), /application\/json/);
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
