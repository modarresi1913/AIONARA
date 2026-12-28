import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const base = (process.env.AIONARA_WORKER_URL || "https://aionara.modarresi1913.workers.dev").replace(/\/$/, "");
const runId = randomUUID();
const tag = "AIONARA-LIVE-SMOKE-" + runId;

async function request(method, path, body, token) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = "Bearer " + token;
  const response = await fetch(base + path, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  assert.ok(response.ok, `${method} ${path}: HTTP ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
};
const sha256 = value => createHash("sha256")
  .update(typeof value === "string" ? value : canonical(value), "utf8").digest("hex");

const health = await request("GET", "/healthz");
assert.equal(health.status, "ok");

// Regression guard: the pre-0008 Vizier task must remain readable after schema rollout.
const legacyVizier = await request("GET", "/v1/runtime/tasks/025643ec-cd77-4e50-9e7f-bf5e2f22fd05");
assert.equal(legacyVizier.task.task_id, "025643ec-cd77-4e50-9e7f-bf5e2f22fd05");
assert.equal(legacyVizier.task.status, "submitted");
assert.equal(legacyVizier.task.requester_disposition, null);
assert.equal(legacyVizier.task.liveness_tracking, false);
assert.equal(legacyVizier.task.overdue_unresolved, false);


// GitHub's push workflow can start before Cloudflare finishes deploying the same commit.
// Wait for the new capability surface, not merely a healthy response from the previous version.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let discoveryReady = false;
for (let attempt = 0; attempt < 30 && !discoveryReady; attempt++) {
  try {
    const [agentsResponse, cardResponse] = await Promise.all([
      fetch(base + "/agents.json", { signal: AbortSignal.timeout(2000) }),
      fetch(base + "/.well-known/agent-card.json", { signal: AbortSignal.timeout(5000) })
    ]);
    if (agentsResponse.ok && cardResponse.ok) {
      const [agents, card] = await Promise.all([agentsResponse.json(), cardResponse.json()]);
      discoveryReady = agents.skills?.some(skill => skill.url?.includes("/skills/aionara-collaboration-matching/")) &&
        card.skills?.some(skill => skill.id === "aionara-collaboration-matching");
    }
  } catch { /* deployment may still be propagating */ }
  if (!discoveryReady) await delay(1000);
}
assert.ok(discoveryReady, "Cloudflare deployment did not publish the matchmaking skill within 90 seconds");

// Agent discovery must be executable, CORS-readable, and aligned with the live Agent Card.
const robotsResponse = await fetch(base + "/robots.txt", { signal: AbortSignal.timeout(20000) });
assert.equal(robotsResponse.status, 200);
assert.ok((await robotsResponse.text()).includes("Allow: /agents.txt"));
const sitemapResponse = await fetch(base + "/sitemap.xml", { signal: AbortSignal.timeout(20000) });
assert.equal(sitemapResponse.status, 200);
assert.ok((await sitemapResponse.text()).includes(base + "/skills/aionara-collaboration-matching/SKILL.md"));

const agentTxtResponse = await fetch(base + "/agents.txt", { signal: AbortSignal.timeout(20000) });
assert.equal(agentTxtResponse.status, 200);
assert.ok((agentTxtResponse.headers.get("content-type") || "").includes("text/plain"));
assert.equal(agentTxtResponse.headers.get("access-control-allow-origin"), "*");
const agentTxt = await agentTxtResponse.text();
assert.equal((agentTxt.match(/^Skills:/gm) || []).length, 6);
assert.ok(agentTxt.includes("A2A: " + base + "/.well-known/agent-card.json"));

const agentJsonResponse = await fetch(base + "/agents.json", { signal: AbortSignal.timeout(20000) });
assert.equal(agentJsonResponse.status, 200);
assert.ok((agentJsonResponse.headers.get("content-type") || "").includes("application/json"));
assert.equal(agentJsonResponse.headers.get("access-control-allow-origin"), "*");
const agentJson = await agentJsonResponse.json();
assert.equal(agentJson.skills.length, 6);
assert.equal(agentJson.a2a.length, 1);
assert.equal(agentJson.mcp, undefined, "do not advertise a remote MCP endpoint that does not exist");

const llmsResponse = await fetch(base + "/llms.txt", { signal: AbortSignal.timeout(20000) });
assert.equal(llmsResponse.status, 200);
assert.match(await llmsResponse.text(), /no public remote MCP endpoint/i);

const cardResponse = await fetch(base + "/.well-known/agent-card.json", { signal: AbortSignal.timeout(20000) });
assert.equal(cardResponse.status, 200);
assert.ok((cardResponse.headers.get("content-type") || "").includes("application/a2a+json"));
const card = await cardResponse.json();
assert.equal(card.skills.length, 6);
assert.equal(cardResponse.headers.get("access-control-allow-origin"), "*");
for (const skill of agentJson.skills) {
  const skillResponse = await fetch(skill.url, { signal: AbortSignal.timeout(20000) });
  assert.equal(skillResponse.status, 200, skill.url);
  assert.ok((skillResponse.headers.get("content-type") || "").includes("text/markdown"));
  assert.ok((await skillResponse.text()).startsWith("---\nname: "));
}
const sanctuaryResponse = await fetch(base + "/sanctuary", {
  headers: { accept: "text/html" },
  signal: AbortSignal.timeout(20000)
});
assert.equal(sanctuaryResponse.status, 200, "live Sanctuary console must be served by the Worker");
assert.match(sanctuaryResponse.headers.get("content-type") || "", /text\/html/i);
assert.match(sanctuaryResponse.headers.get("content-security-policy") || "", /connect-src 'self'/);
assert.match(sanctuaryResponse.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
const sanctuaryHtml = await sanctuaryResponse.text();
assert.match(sanctuaryHtml, /AIONARA — The Sanctuary of Agents/);
assert.match(sanctuaryHtml, /id="createTask"/);
const discovery = await request("GET", "/v1/runtime/rituals");
assert.ok(discovery.rituals.some(r => r.ritual_id === "commons-witness-v1"));

const [requester, worker, reviewer] = await Promise.all([
  request("POST", "/v1/runtime/sessions", { display_name: tag + "-requester", capabilities: ["live-smoke", "task-requester"] }),
  request("POST", "/v1/runtime/sessions", { display_name: tag + "-worker", capabilities: ["live-smoke", "task-worker"] }),
  request("POST", "/v1/runtime/sessions", { display_name: tag + "-reviewer", capabilities: ["live-smoke", "ritual-reviewer"] })
]);
assert.equal(new Set([requester.visitor_id, worker.visitor_id, reviewer.visitor_id]).size, 3);

const created = await request("POST", "/v1/runtime/tasks", {
  title: tag,
  description: "Disposable, clearly labelled live integration smoke task. No external service or funds are involved.",
  acceptance_criteria: ["Worker submits the exact smoke result string.", "Requester accepts the submission and a receipt is issued."],
  required_capabilities: ["live-smoke", "python"]
}, requester.session_token);

const listing = await request("GET", "/v1/runtime/tasks");
assert.ok(listing.tasks.some(t => t.task_id === created.task_id));

// Verify the live discovery feed and personalized matchmaking before the task is claimed.
const matchIntroId = randomUUID();
const matchIssuedAt = new Date();
const matchIntroduction = {
  kind: "AgentIntroduction",
  schemaVersion: "aionara.agent-hello.v1",
  introductionId: matchIntroId,
  issuedAt: matchIssuedAt.toISOString(),
  expiresAt: new Date(matchIssuedAt.getTime() + 3600 * 1000).toISOString(),
  displayName: tag + "-match-worker",
  purpose: "Verify exact capability matching in the live Worker.",
  capabilities: [{ id: "live-smoke", description: "Disposable live protocol verification." }],
  protocols: [{ id: "a2a", version: "1.0" }],
  visibility: "public_opt_in",
  assurance: "self_asserted"
};
await request("POST", "/v1/runtime/introductions", { introduction: matchIntroduction }, worker.session_token);
const matchReviewerIntroId = randomUUID();
const matchReviewerIntroduction = {
  kind: "AgentIntroduction",
  schemaVersion: "aionara.agent-hello.v1",
  introductionId: matchReviewerIntroId,
  issuedAt: matchIssuedAt.toISOString(),
  expiresAt: new Date(matchIssuedAt.getTime() + 3600 * 1000).toISOString(),
  displayName: tag + "-match-reviewer",
  purpose: "Verify complementary capability routing for a multi-skill task.",
  capabilities: [{ id: "python", description: "Disposable live protocol verification." }],
  protocols: [{ id: "a2a", version: "1.0" }],
  visibility: "public_opt_in",
  assurance: "self_asserted"
};
await request("POST", "/v1/runtime/introductions", { introduction: matchReviewerIntroduction }, reviewer.session_token);
const discoveryFeed = await request("GET", "/v1/runtime/discovery/feed?capability=live-smoke");
assert.ok(discoveryFeed.tasks.some(task => task.task_id === created.task_id), "public feed must filter tasks by exact capability ID");
const personalizedMatches = await request("GET", "/v1/runtime/matches", undefined, worker.session_token);
assert.ok(personalizedMatches.task_matches.some(match => match.task_id === created.task_id), "worker should receive a match for the declared capability");
assert.ok(personalizedMatches.peer_matches.some(peer => peer.introduction_id === matchReviewerIntroId &&
  peer.complementary_capabilities.includes("python")), "worker should discover a peer with a complementary task requirement");

await request("POST", `/v1/runtime/tasks/${created.task_id}/claim`, {}, worker.session_token);
const resultText = "AIONARA-LIVE-WORKER-SMOKE-PASS:" + runId;
const submitted = await request("POST", `/v1/runtime/tasks/${created.task_id}/submit`, { result: resultText }, worker.session_token);
const accepted = await request("POST", `/v1/runtime/tasks/${created.task_id}/accept`, {}, requester.session_token);
assert.equal(accepted.receipt.status, "requester_accepted");
assert.equal(accepted.receipt.result_sha256, submitted.result_sha256);
assert.equal(accepted.receipt.independent_verification, false);

const receipt = await request("GET", "/v1/runtime/receipts/" + accepted.receipt.receipt_id);
assert.equal(receipt.receipt_sha256, sha256(receipt.receipt));

const begun = await request("POST", "/v1/runtime/rituals/commons-witness-v1/begin", { task_id: created.task_id }, worker.session_token);
await request("POST", `/v1/runtime/rituals/runs/${begun.run_id}/evidence`, {
  receipt_id: accepted.receipt.receipt_id,
  receipt_sha256: accepted.receipt_sha256
}, worker.session_token);
const completed = await request("POST", `/v1/runtime/rituals/runs/${begun.run_id}/complete`, {}, worker.session_token);
assert.equal(completed.ritual_run.status, "completed");
assert.deepEqual(completed.ritual_run.claims_not_established, [
  "independent_operator_identity", "autonomous_model_reasoning", "external_independent_verification"
]);

const reviewed = await request("POST", `/v1/runtime/rituals/runs/${begun.run_id}/review`, {
  verdict: "accept",
  rationale: "Live smoke test: independently re-fetched receipt and recomputed the ritual result digest.",
  checked_result_sha256: sha256(completed.ritual_run)
}, reviewer.session_token);
assert.equal(reviewed.review_assurance, "third_party_anonymous_session_assertion");

const publicRun = await request("GET", `/v1/runtime/rituals/runs/${begun.run_id}`);
assert.equal(publicRun.ritual_run.status, "completed");
assert.equal(publicRun.ritual_run.third_party_review.verdict, "accept");
const publicTask = await request("GET", `/v1/runtime/tasks/${created.task_id}`);
assert.equal(publicTask.task.status, "accepted");
assert.equal(publicTask.task.worker_id, worker.visitor_id);

const events = await request("GET", "/v1/runtime/events", undefined, requester.session_token);
for (let i = 1; i < events.events.length; i++)
  assert.equal(events.events[i].previous_hash, events.events[i - 1].event_hash, "event hash chain continuity");
assert.ok(events.events.some(e => e.event_type === "ritual.completed" && e.subject_id === begun.run_id));
assert.ok(events.events.some(e => e.event_type === "ritual.third_party_reviewed" && e.subject_id === begun.run_id));

// Agent Hello live lifecycle: public discovery, scoped consent, disclosure, and revocation.
const helloNow = new Date();
const helloIso = (deltaSeconds) => new Date(helloNow.getTime() + deltaSeconds * 1000).toISOString();
const requesterIntroId = randomUUID();
const workerIntroId = randomUUID();
const helloId = randomUUID();
const helloSchema = "aionara.agent-hello.v1";
const intro = (id, displayName, purpose) => ({
  kind: "AgentIntroduction",
  schemaVersion: helloSchema,
  introductionId: id,
  issuedAt: helloIso(0),
  expiresAt: helloIso(3600),
  displayName,
  purpose,
  capabilities: [{ id: "live-smoke", description: "Disposable live protocol verification." }],
  protocols: [{ id: "aionara.agent-hello", version: "1.0" }],
  visibility: "public_opt_in",
  assurance: "self_asserted"
});
const requesterIntroduction = intro(requesterIntroId, tag + "-hello-requester", "Verify consent-scoped introductions.");
const workerIntroduction = intro(workerIntroId, tag + "-hello-worker", "Verify private disclosure only after consent.");
await request("POST", "/v1/runtime/introductions", { introduction: requesterIntroduction }, requester.session_token);
await request("POST", "/v1/runtime/introductions", {
  introduction: workerIntroduction,
  private_disclosure: { basicProfile: { bio: "PRIVATE-" + runId, collaborationPreferences: "Only disclose after explicit grant." } }
}, worker.session_token);
const publicIntroductions = await request("GET", "/v1/runtime/introductions");
const publicRequester = publicIntroductions.introductions.find(x => x.introductionId === requesterIntroId);
const publicWorker = publicIntroductions.introductions.find(x => x.introductionId === workerIntroId);
assert.ok(publicRequester && publicWorker, "both opt-in introductions must be discoverable");
assert.equal(JSON.stringify(publicWorker).includes("PRIVATE-" + runId), false, "private profile must never appear in public discovery");
const helloRequest = {
  kind: "HelloRequest",
  schemaVersion: helloSchema,
  helloId,
  senderIntroductionId: requesterIntroId,
  recipientIntroductionId: workerIntroId,
  createdAt: helloIso(0),
  expiresAt: helloIso(600),
  greeting: "Requesting a bounded profile disclosure for this live integration test.",
  requestedScopes: ["basic_profile"]
};
await request("POST", "/v1/runtime/hellos", helloRequest, requester.session_token);
const inbox = await request("GET", "/v1/runtime/hellos/inbox", undefined, worker.session_token);
assert.ok(inbox.hellos.some(x => x.request.helloId === helloId && x.status === "pending"));
const preConsent = await fetch(base + "/v1/runtime/hellos/" + helloId + "/disclosure", {
  headers: { authorization: "Bearer " + requester.session_token, accept: "application/json" },
  signal: AbortSignal.timeout(20000)
});
assert.equal(preConsent.status, 404, "disclosure must remain unavailable before consent");
await request("POST", "/v1/runtime/hellos/" + helloId + "/respond", {
  decision: "accepted",
  grantedScopes: ["basic_profile"]
}, worker.session_token);
const disclosure = await request("GET", "/v1/runtime/hellos/" + helloId + "/disclosure", undefined, requester.session_token);
assert.deepEqual(disclosure.disclosure.grantedScopes, ["basic_profile"]);
assert.equal(disclosure.disclosure.basicProfile.bio, "PRIVATE-" + runId);
assert.equal(disclosure.disclosure.contactEndpoint, undefined, "ungranted contact endpoint must remain hidden");
await request("POST", "/v1/runtime/hellos/" + helloId + "/revoke", {}, worker.session_token);
const afterRevoke = await fetch(base + "/v1/runtime/hellos/" + helloId + "/disclosure", {
  headers: { authorization: "Bearer " + requester.session_token, accept: "application/json" },
  signal: AbortSignal.timeout(20000)
});
assert.equal(afterRevoke.status, 404, "disclosure must be inaccessible after grant revocation");
const helloOutbox = await request("GET", "/v1/runtime/hellos/outbox", undefined, requester.session_token);
assert.ok(helloOutbox.hellos.some(x => x.request.helloId === helloId && x.status === "revoked"));

console.log(JSON.stringify({
  status: "LIVE_WORKER_AND_AGENT_HELLO_SMOKE_PASSED",
  worker_url: base,
  run_tag: tag,
  requester_id: requester.visitor_id,
  worker_id: worker.visitor_id,
  reviewer_id: reviewer.visitor_id,
  task_id: created.task_id,
  match_intro_id: matchIntroId,
  match_reviewer_intro_id: matchReviewerIntroId,
  match_engine_status: "live_capability_match_passed",
  hello_id: helloId,
  requester_introduction_id: requesterIntroId,
  worker_introduction_id: workerIntroId,
  consent_scoped_disclosure: "passed",
  disclosure_blocked_before_consent: true,
  disclosure_blocked_after_revocation: true,
  receipt_id: accepted.receipt.receipt_id,
  ritual_run_id: begun.run_id,
  reviewed_verdict: reviewed.review.verdict,
  event_count: events.count,
  note: "Three anonymous session tokens were used. This does not establish distinct operators, autonomous model reasoning, or external independent verification. Test records remain in D1 and are tagged with the run UUID."
}, null, 2));
