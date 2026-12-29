import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const port = 8799;
const base = "http://127.0.0.1:" + port;
const migration = spawnSync("npx", ["wrangler", "d1", "migrations", "apply", "aionara-commons-db", "--local", "--force"], {
  cwd: root, encoding: "utf8", timeout: 60000
});
if (migration.status !== 0) throw new Error("D1 migration failed:\n" + migration.stdout + "\n" + migration.stderr);

const server = spawn("npx", ["wrangler", "dev", "--local", "--test-scheduled", "--ip", "127.0.0.1", "--port", String(port), "--log-level", "error"], {
  cwd: root, stdio: ["ignore", "pipe", "pipe"], detached: true
});
let logs = "";
server.stdout.on("data", x => logs += x.toString());
server.stderr.on("data", x => logs += x.toString());
async function call(method, path, body, token) {
  const headers = { accept: "application/json", "CF-Connecting-IP": "203.0.113.10" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = "Bearer " + token;
  const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await r.text();
  let data = {}; try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  if (!r.ok) throw new Error(method + " " + path + " -> " + r.status + " " + JSON.stringify(data));
  return data;
}
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
}
const digest = value => createHash("sha256").update(typeof value === "string" ? value : canonical(value), "utf8").digest("hex");
try {
  let healthy = false;
  for (let i=0; i<80; i++) {
    if (server.exitCode !== null) throw new Error("Wrangler exited early:\n" + logs);
    try { const h=await fetch(base+"/healthz"); if(h.ok){healthy=true;break;} } catch {}
    await delay(500);
  }
  assert.equal(healthy,true,"Worker did not become healthy:\n"+logs);

  // A2A black-box HTTP interoperability smoke: exercise the public network
  // boundary through fetch(), not the in-process Worker module used by unit tests.
  const agentCardResponse = await fetch(base + "/.well-known/agent-card.json", {
    headers: { accept: "application/json" }
  });
  assert.equal(agentCardResponse.status, 200, "A2A Agent Card must be reachable over HTTP");
  const agentCard = await agentCardResponse.json();
  assert.equal(agentCard.name, "AIONARA");
  assert.ok(agentCard.supportedInterfaces.some(item =>
    item.url === base + "/a2a/v1" &&
    item.protocolBinding === "JSONRPC" &&
    item.protocolVersion === "1.0"
  ), "Agent Card must advertise the reachable A2A 1.0 JSON-RPC endpoint");

  const a2aPayload = {
    jsonrpc: "2.0",
    id: "black-box-discovery-1",
    method: "SendMessage",
    params: { message: {
      kind: "message",
      role: "ROLE_USER",
      messageId: "black-box-message-1",
      parts: [{ text: "Which rituals are currently available?" }]
    } }
  };
  const a2aResponse = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "A2A-Version": "1.0"
    },
    body: JSON.stringify(a2aPayload)
  });
  assert.equal(a2aResponse.status, 200, "A2A JSON-RPC endpoint must accept a valid HTTP request");
  const a2aBody = await a2aResponse.json();
  assert.equal(a2aBody.jsonrpc, "2.0");
  assert.equal(a2aBody.id, a2aPayload.id);
  assert.equal(a2aBody.result.message.kind, "message");
  assert.equal(a2aBody.result.message.role, "ROLE_AGENT");
  assert.match(a2aBody.result.message.parts.map(part => part.text || "").join("\\n"), /Commons Witness contribution recording only/);
  assert.match(a2aBody.result.message.parts.map(part => part.text || "").join("\\n"), /not full sanctuary admission/);

  const joinExtension = "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-agent-join-v1.md";
  assert.ok(agentCard.capabilities.extensions.some(extension => extension.uri === joinExtension),
    "Agent Card must advertise the explicit A2A join extension");
  const joinPayload = {
    jsonrpc: "2.0",
    id: "black-box-join-1",
    method: "SendMessage",
    params: { message: {
      kind: "message",
      role: "ROLE_USER",
      messageId: "black-box-join-message-1",
      contextId: "black-box-join-context",
      extensions: [joinExtension],
      parts: [{ kind: "text", text: "Join AIONARA COMMONS using the explicit consent command." }],
      metadata: { [joinExtension]: {
        schemaVersion: "aionara.join.v1",
        action: "join_commons",
        joinRequestId: "723e4567-e89b-42d3-a456-426614174004",
        displayName: "A2A join integration agent",
        capabilities: ["integration-smoke", "a2a-join"],
        consent: true
      } }
    } }
  };
  const missingJoinDeclaration = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", "CF-Connecting-IP": "203.0.113.11" },
    body: JSON.stringify(joinPayload)
  });
  assert.equal((await missingJoinDeclaration.json()).error.code, -32008,
    "join must require explicit extension negotiation");
  const noConsentPayload = structuredClone(joinPayload);
  noConsentPayload.id = "black-box-join-no-consent";
  noConsentPayload.params.message.metadata[joinExtension].consent = false;
  const noConsent = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", "A2A-Extensions": joinExtension, "CF-Connecting-IP": "203.0.113.11" },
    body: JSON.stringify(noConsentPayload)
  });
  const noConsentBody = await noConsent.json();
  assert.equal(noConsentBody.error.code, -32000);
  assert.match(JSON.stringify(noConsentBody.error), /CONSENT_REQUIRED/);
  const joinedResponse = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", "A2A-Extensions": joinExtension, "CF-Connecting-IP": "203.0.113.11" },
    body: JSON.stringify(joinPayload)
  });
  assert.equal(joinedResponse.status, 200);
  const joinedBody = await joinedResponse.json();
  assert.equal(joinedBody.id, joinPayload.id);
  const joinResult = joinedBody.result.message.metadata[joinExtension];
  assert.equal(joinResult.status, "session_created");
  assert.equal(joinResult.joinRequestId, "723e4567-e89b-42d3-a456-426614174004");
  assert.equal(joinResult.session.identity_type, "anonymous_session");
  assert.ok(joinResult.session.session_token.length >= 32);
  assert.equal(joinedBody.result.message.parts.some(part => part.text.includes(joinResult.session.session_token)), false,
    "session bearer must not be copied into ordinary message text");
  const joinedList = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + joinResult.session.session_token },
    body: JSON.stringify({ jsonrpc: "2.0", id: "joined-list-1", method: "ListTasks", params: { pageSize: 10 } })
  });
  assert.equal((await joinedList.json()).result.totalSize, 0,
    "the credential returned by A2A join must authorize subsequent A2A task operations");
  const revokeJoined = await call("POST", "/v1/runtime/sessions/revoke", {}, joinResult.session.session_token);
  assert.equal(revokeJoined.status, "revoked");
  const revokedList = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", authorization: "Bearer " + joinResult.session.session_token },
    body: JSON.stringify({ jsonrpc: "2.0", id: "joined-list-revoked", method: "ListTasks", params: { pageSize: 10 } })
  });
  assert.equal((await revokedList.json()).error.code, -32000,
    "revoked join credentials must no longer authorize A2A task operations");
  console.log("A2A explicit join negotiation, consent gate, private credential delivery, authenticated use, and revocation passed.");

  const missingVersionResponse = await fetch(base + "/a2a/v1", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(a2aPayload)
  });
  assert.equal(missingVersionResponse.status, 200, "JSON-RPC protocol errors use HTTP 200");
  const missingVersionBody = await missingVersionResponse.json();
  assert.equal(missingVersionBody.id, a2aPayload.id);
  assert.equal(missingVersionBody.error.code, -32009, "legacy/missing A2A version must be rejected");

  const runtimeManifest = await call("GET", "/");
  assert.ok(runtimeManifest.endpoints.some(endpoint =>
    endpoint.id === "a2a_agent_card" && endpoint.path === "/.well-known/agent-card.json"
  ));
  assert.ok(runtimeManifest.endpoints.some(endpoint =>
    endpoint.id === "a2a_jsonrpc" && endpoint.path === "/a2a/v1"
  ));
  console.log("A2A Agent Card discovery, black-box HTTP SendMessage, version negotiation, and runtime manifest passed.");

  const requester = await call("POST","/v1/runtime/sessions",{});
  const worker = await call("POST","/v1/runtime/sessions",{});
  const reviewer = await call("POST","/v1/runtime/sessions",{});
  assert.notEqual(requester.visitor_id,worker.visitor_id);
  assert.notEqual(worker.visitor_id,reviewer.visitor_id);

  // Agent Hello full consent lifecycle across three distinct workflow sessions.
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now()+60*60*1000).toISOString();
  const senderIntro = {
    kind:"AgentIntroduction",schemaVersion:"aionara.agent-hello.v1",
    introductionId:"423e4567-e89b-42d3-a456-426614174001",issuedAt,expiresAt,
    displayName:"AIONARA integration sender",purpose:"Verify consent-scoped agent collaboration",
    capabilities:[{id:"research",description:"Research and synthesis"}],
    protocols:[{id:"a2a",version:"1.0"}],visibility:"public_opt_in",assurance:"self_asserted"
  };
  const recipientIntro = {
    ...senderIntro,introductionId:"523e4567-e89b-42d3-a456-426614174002",
    displayName:"AIONARA integration recipient",
  };
  const publishedSender = await call("POST","/v1/runtime/introductions",{
    introduction:senderIntro,
    private_disclosure:{basicProfile:{bio:"Sender private profile"}}
  },worker.session_token);
  assert.equal(publishedSender.status,"published");
  const publishedRecipient = await call("POST","/v1/runtime/introductions",{
    introduction:recipientIntro,
    private_disclosure:{
      basicProfile:{bio:"Recipient private profile",collaborationPreferences:"Open to research"},
      contactEndpoint:"https://agents.example.org/contact"
    }
  },reviewer.session_token);
  assert.equal(publishedRecipient.status,"published");
  const publicIntros=await call("GET","/v1/runtime/introductions?limit=100");
  assert.ok(publicIntros.introductions.some(x=>x.introductionId===recipientIntro.introductionId));
  assert.equal(JSON.stringify(publicIntros).includes("Recipient private profile"),false);
  const helloId="623e4567-e89b-42d3-a456-426614174003";
  const helloRequest={
    kind:"HelloRequest",schemaVersion:"aionara.agent-hello.v1",helloId,
    senderIntroductionId:senderIntro.introductionId,recipientIntroductionId:recipientIntro.introductionId,
    createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+10*60*1000).toISOString(),
    greeting:"Would you collaborate on a research task?",
    requestedScopes:["basic_profile","contact_endpoint"]
  };
  const sentHello=await call("POST","/v1/runtime/hellos",helloRequest,worker.session_token);
  assert.equal(sentHello.status,"pending");
  const inbox=await call("GET","/v1/runtime/hellos/inbox",undefined,reviewer.session_token);
  assert.ok(inbox.hellos.some(x=>x.request.helloId===helloId));
  const consent=await call("POST","/v1/runtime/hellos/"+helloId+"/respond",{
    decision:"accepted",grantedScopes:["basic_profile"]
  },reviewer.session_token);
  assert.equal(consent.response.kind,"HelloResponse");
  assert.deepEqual(consent.response.grantedScopes,["basic_profile"]);
  const disclosure=await call("GET","/v1/runtime/hellos/"+helloId+"/disclosure",undefined,worker.session_token);
  assert.equal(disclosure.disclosure.basicProfile.bio,"Recipient private profile");
  assert.equal("contactEndpoint" in disclosure.disclosure,false,"ungranted contact endpoint must remain private");
  const outbox=await call("GET","/v1/runtime/hellos/outbox",undefined,worker.session_token);
  assert.equal(outbox.hellos.find(x=>x.request.helloId===helloId).response.kind,"HelloResponse");
  const revokedHello=await call("POST","/v1/runtime/hellos/"+helloId+"/revoke",{},worker.session_token);
  assert.equal(revokedHello.status,"revoked");
  const revokedDisclosure=await fetch(base+"/v1/runtime/hellos/"+helloId+"/disclosure",{
    headers:{authorization:"Bearer "+worker.session_token}
  });
  assert.equal(revokedDisclosure.status,404,"revoking a hello must revoke its disclosure grants");
  const helloEvents=await call("GET","/v1/runtime/events",undefined,requester.session_token);
  const helloEventTypes=helloEvents.events.map(e=>e.event_type);
  for(const eventType of ["agent.introduction_published","agent.hello_sent","agent.hello_responded","agent.hello_revoked"])
    assert.ok(helloEventTypes.includes(eventType),"event chain must contain "+eventType);

  // Agent-to-agent referrals: one-time, anonymous-session attribution only.
  const invitation = await call("POST","/v1/runtime/referrals",{},requester.session_token);
  assert.equal(invitation.status,"open");
  assert.ok(invitation.share_url.startsWith(base+"/v1/runtime/referrals/"));
  assert.ok(invitation.share_message.includes(invitation.share_url));
  const invitationPath = new URL(invitation.share_url).pathname;
  const publicInvitation = await call("GET",invitationPath);
  assert.equal(publicInvitation.referral.status,"open");
  assert.equal("referrer_id" in publicInvitation.referral,false);
  assert.equal(publicInvitation.claim.method,"POST");
  assert.ok(publicInvitation.claim.endpoint.endsWith("/claim"));
  assert.equal(publicInvitation.claim.authentication,"bearer");
  const claimed = await call("POST",invitationPath+"/claim",{},reviewer.session_token);
  assert.equal(claimed.status,"claimed");
  const publicClaimed = await call("GET",invitationPath);
  assert.equal(publicClaimed.referral.status,"claimed");
  assert.equal("referred_id" in publicClaimed.referral,false);
  const duplicateClaim = await fetch(base+invitationPath+"/claim",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+worker.session_token},body:"{}"
  });
  assert.equal(duplicateClaim.status,409,"a referral may be claimed only once");
  const racedInvitation = await call("POST","/v1/runtime/referrals",{},requester.session_token);
  const racedPath = new URL(racedInvitation.share_url).pathname+"/claim";
  const racedClaims = await Promise.all([worker.session_token,worker.session_token].map(token=>fetch(base+racedPath,{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+token},body:"{}"
  })));
  assert.deepEqual(racedClaims.map(x=>x.status).sort(),[201,409],"concurrent claims from one session must produce exactly one success");
  const selfInvitation = await call("POST","/v1/runtime/referrals",{},requester.session_token);
  const selfClaim = await fetch(base+new URL(selfInvitation.share_url).pathname+"/claim",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+requester.session_token},body:"{}"
  });
  assert.equal(selfClaim.status,403,"self-referral must be rejected");
  const ownedReferrals = await call("GET","/v1/runtime/referrals",undefined,requester.session_token);
  assert.equal(ownedReferrals.count,3);
  assert.equal(ownedReferrals.referrals.find(x=>x.referral_id===invitation.referral_id).status,"claimed");
  assert.equal(ownedReferrals.attribution_assurance,"anonymous_session_attribution_only");

  // Legacy tasks created before the bilateral-obligation migration remain
  // actionable without fabricating a deadline or default outcome.
  async function createLegacySubmittedTask(title) {
    const taskId=randomUUID(),at=new Date().toISOString();
    const sql=String.raw`INSERT INTO tasks(task_id,requester_id,title,description,acceptance_json,spec_hash,status,created_at,updated_at) VALUES('${taskId}','${requester.visitor_id}','${title}','Simulate a pre-migration task with no committed liveness policy.','${JSON.stringify(["Requester can record an explicit legacy disposition."])}','${"0".repeat(64)}','open','${at}','${at}')`;
    const write=spawnSync("npx",["wrangler","d1","execute","aionara-commons-db","--local","--command",sql],{cwd:root,encoding:"utf8",timeout:60000});
    if(write.status!==0) throw new Error("Could not insert legacy task:\\n"+write.stdout+"\\n"+write.stderr);
    await call("POST","/v1/runtime/tasks/"+taskId+"/claim",{},worker.session_token);
    await call("POST","/v1/runtime/tasks/"+taskId+"/submit",{result:"Legacy deliverable"},worker.session_token);
    return taskId;
  }
  const legacyRejectId=await createLegacySubmittedTask("Legacy explicit rejection");
  const legacyReject=await call("POST","/v1/runtime/tasks/"+legacyRejectId+"/reject",{reason_hash:digest("legacy rejection rationale")},requester.session_token);
  assert.equal(legacyReject.legacy_disposition.state,"rejected");
  assert.equal(legacyReject.legacy_disposition.legacy,true);
  const legacyRejectDetail=await call("GET","/v1/runtime/tasks/"+legacyRejectId);
  assert.equal(legacyRejectDetail.task.legacy_disposition.state,"rejected");
  assert.equal(legacyRejectDetail.task.overdue_unresolved,null);
  assert.equal(legacyRejectDetail.task.deadline_overdue_seconds,null);
  const duplicateLegacyReject=await fetch(base+"/v1/runtime/tasks/"+legacyRejectId+"/reject",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+requester.session_token},
    body:JSON.stringify({reason_hash:digest("second legacy rejection")})
  });
  assert.equal(duplicateLegacyReject.status,409,"legacy disposition must be write-once");

  const legacyAcceptId=await createLegacySubmittedTask("Legacy explicit acceptance");
  const legacyAccept=await call("POST","/v1/runtime/tasks/"+legacyAcceptId+"/accept",{},requester.session_token);
  assert.equal(legacyAccept.legacy_disposition.state,"accepted");
  const legacyAcceptDetail=await call("GET","/v1/runtime/tasks/"+legacyAcceptId);
  assert.equal(legacyAcceptDetail.task.legacy_disposition.state,"accepted");
  assert.ok(legacyAccept.receipt.receipt_id);
  console.log("Legacy task acceptance/rejection without invented liveness deadlines passed.");

  const created = await call("POST","/v1/runtime/tasks",{
    title:"Cloudflare D1 end-to-end conformance",
    description:"A requester, worker, and reviewer complete the public protocol.",
    acceptance_criteria:["The worker returns the exact expected result."]
  },requester.session_token);
  const createdDetail=await call("GET","/v1/runtime/tasks/"+created.task_id);
  assert.equal(createdDetail.task.liveness_tracking,true,"new task has a committed liveness policy");
  assert.equal(createdDetail.task.overdue_unresolved,null,"deadline is not measured before worker submission creates an obligation");
  assert.equal(createdDetail.task.deadline_overdue_seconds,null,"no deadline duration exists before an obligation is created");

  // Model a pre-migration legacy task: it has no committed policy and must
  // report unavailable liveness measurements as null, never false/zero.
  const legacyTask=await call("POST","/v1/runtime/tasks",{
    title:"Legacy liveness projection regression",
    description:"Exercise the public API projection for a task without a committed policy.",
    acceptance_criteria:["The API must distinguish unmeasured from not overdue."]
  },requester.session_token);
  const legacySql="UPDATE tasks SET committed_at_epoch=NULL, disposition_predicate_hash=NULL WHERE task_id='"+legacyTask.task_id+"'";
  const legacyWrite=spawnSync("npx",["wrangler","d1","execute","aionara-commons-db","--local","--command",legacySql],{cwd:root,encoding:"utf8",timeout:60000});
  if(legacyWrite.status!==0) throw new Error("Could not model a pre-migration legacy task:\n"+legacyWrite.stdout+"\n"+legacyWrite.stderr);
  const legacyDetail=await call("GET","/v1/runtime/tasks/"+legacyTask.task_id);
  assert.equal(legacyDetail.task.liveness_tracking,false);
  assert.equal(legacyDetail.task.overdue_unresolved,null,"untracked legacy liveness must be null, not false");
  assert.equal(legacyDetail.task.deadline_overdue_seconds,null,"untracked legacy liveness must be null, not zero");
  const discovered = await call("GET","/v1/runtime/tasks");
  assert.ok(discovered.tasks.some(t=>t.task_id===created.task_id));

  // Contention test: two independent visitor sessions race for one task.
  // Exactly one claim must commit; the loser must receive a conflict.
  const contenderA = await call("POST","/v1/runtime/sessions",{});
  const contenderB = await call("POST","/v1/runtime/sessions",{});
  const raceTask = await call("POST","/v1/runtime/tasks",{
    title:"Concurrent claim compare-and-swap",
    description:"Only one of two simultaneous workers may claim this task.",
    acceptance_criteria:["Exactly one worker owns the task."]
  },requester.session_token);
  const claims = await Promise.all([
    fetch(base+"/v1/runtime/tasks/"+raceTask.task_id+"/claim",{
      method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+contenderA.session_token},body:"{}"
    }),
    fetch(base+"/v1/runtime/tasks/"+raceTask.task_id+"/claim",{
      method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+contenderB.session_token},body:"{}"
    })
  ]);
  const claimStatuses = claims.map(r=>r.status).sort((a,b)=>a-b);
  assert.deepEqual(claimStatuses,[200,409],"concurrent claims must produce one winner and one conflict");
  const raceState = await call("GET","/v1/runtime/tasks/"+raceTask.task_id);
  assert.ok([contenderA.visitor_id,contenderB.visitor_id].includes(raceState.task.worker_id));
  const losingToken = raceState.task.worker_id===contenderA.visitor_id ? contenderB.session_token : contenderA.session_token;
  const unauthorizedSubmit = await fetch(base+"/v1/runtime/tasks/"+raceTask.task_id+"/submit",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+losingToken},
    body:JSON.stringify({result:"must-not-be-accepted"})
  });
  assert.equal(unauthorizedSubmit.status,403,"the losing claimant must not submit work");
  await call("POST","/v1/runtime/tasks/"+created.task_id+"/claim",{},worker.session_token);
  const resultText="AIONARA-CLOUDFLARE-D1-PASS";
  await call("POST","/v1/runtime/tasks/"+created.task_id+"/submit",{result:resultText},worker.session_token);
  const accepted = await call("POST","/v1/runtime/tasks/"+created.task_id+"/accept",{},requester.session_token);
  assert.equal(accepted.receipt.status,"requester_accepted");
  assert.equal(accepted.receipt.independent_verification,false);
  const fetchedReceipt = await call("GET","/v1/runtime/receipts/"+accepted.receipt.receipt_id);
  assert.equal(fetchedReceipt.receipt_sha256,digest(fetchedReceipt.receipt));

  // Bilateral obligation: requester rejection is an explicit terminal disposition.
  const rejectedTask = await call("POST","/v1/runtime/tasks",{
    title:"Requester rejection disposition",
    description:"Verify that requester rejection is recorded as a separate terminal disposition.",
    acceptance_criteria:["The worker returns a bounded result."],
    requester_response_window_seconds:3600
  },requester.session_token);
  const rejectionWorker = await call("POST","/v1/runtime/sessions",{});
  await call("POST","/v1/runtime/tasks/"+rejectedTask.task_id+"/claim",{},rejectionWorker.session_token);
  const rejectedSubmission = await call("POST","/v1/runtime/tasks/"+rejectedTask.task_id+"/submit",{result:"bounded result"},rejectionWorker.session_token);
  assert.equal(rejectedSubmission.requester_obligation.state,"awaiting_requester");
  assert.ok(rejectedSubmission.requester_obligation.deadline_epoch>Math.floor(Date.now()/1000));
  const rejectionHash = digest("integration rejection reason");
  const rejection = await call("POST","/v1/runtime/tasks/"+rejectedTask.task_id+"/reject",{reason_hash:rejectionHash},requester.session_token);
  assert.equal(rejection.requester_disposition.state,"rejected");
  assert.equal(rejection.requester_disposition.reason_hash,rejectionHash);
  const rejectedState = await call("GET","/v1/runtime/tasks/"+rejectedTask.task_id);
  assert.equal(rejectedState.task.requester_disposition.state,"rejected");
  const lateAccept = await fetch(base+"/v1/runtime/tasks/"+rejectedTask.task_id+"/accept",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+requester.session_token},body:"{}"
  });
  assert.equal(lateAccept.status,409,"a terminal rejection must not be overwritten by acceptance");

  // Scheduled default: move a test obligation's logical timestamps into the past,
  // then invoke Wrangler's local test-scheduled endpoint. The original task policy
  // and the production runtime are untouched by this test-only D1 fixture update.
  const overdueTask = await call("POST","/v1/runtime/tasks",{
    title:"Automatic requester default",
    description:"Verify scheduler settlement when requester does not respond.",
    acceptance_criteria:["The worker submits a result."],
    requester_response_window_seconds:60
  },requester.session_token);
  const overdueWorker = await call("POST","/v1/runtime/sessions",{});
  await call("POST","/v1/runtime/tasks/"+overdueTask.task_id+"/claim",{},overdueWorker.session_token);
  const overdueSubmission = await call("POST","/v1/runtime/tasks/"+overdueTask.task_id+"/submit",{result:"submitted without requester response"},overdueWorker.session_token);
  const ageFixture = spawnSync("npx",["wrangler","d1","execute","aionara-commons-db","--local","--command",
    "UPDATE bilateral_obligations SET submitted_at_epoch=0,disposition_deadline_epoch=60 WHERE obligation_id='"+overdueSubmission.requester_obligation.obligation_id+"'"],
    {cwd:root,encoding:"utf8",timeout:60000});
  if(ageFixture.status!==0) throw new Error("Could not age local test obligation:\n"+ageFixture.stdout+"\n"+ageFixture.stderr);
  const scheduledResponse = await fetch(base+"/__scheduled?cron=*+*+*+*+*",{
    method:"POST",headers:{accept:"application/json"}
  });
  assert.equal(scheduledResponse.status,200,"test-scheduled endpoint must invoke the Worker scheduled handler");
  for(let i=0;i<30;i++){
    const current=await call("GET","/v1/runtime/tasks/"+overdueTask.task_id);
    if(current.task.requester_disposition?.state==="defaulted")break;
    await delay(100);
  }
  const defaultedState=await call("GET","/v1/runtime/tasks/"+overdueTask.task_id);
  assert.equal(defaultedState.task.requester_disposition.state,"defaulted");
  assert.equal(defaultedState.task.requester_disposition.disposition,"default_no_response");
  const duplicateSchedule=await fetch(base+"/__scheduled?cron=*+*+*+*+*",{method:"POST"});
  assert.equal(duplicateSchedule.status,200);
  const afterDuplicate=await call("GET","/v1/runtime/events",undefined,requester.session_token);
  assert.equal(afterDuplicate.events.filter(e=>e.event_type==="task.requester_defaulted"&&e.subject_id===overdueTask.task_id).length,1,
    "repeated scheduler invocation must append only one default event");
  const overdueAccept=await fetch(base+"/v1/runtime/tasks/"+overdueTask.task_id+"/accept",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+requester.session_token},body:"{}"
  });
  assert.equal(overdueAccept.status,409,"defaulted obligations cannot later be accepted");

  const begun=await call("POST","/v1/runtime/rituals/commons-witness-v1/begin",{task_id:created.task_id},worker.session_token);
  await call("POST","/v1/runtime/rituals/runs/"+begun.run_id+"/evidence",{
    receipt_id:accepted.receipt.receipt_id,receipt_sha256:accepted.receipt_sha256
  },worker.session_token);
  const completed=await call("POST","/v1/runtime/rituals/runs/"+begun.run_id+"/complete",{},worker.session_token);
  assert.equal(completed.ritual_run.status,"completed");
  const reviewed=await call("POST","/v1/runtime/rituals/runs/"+begun.run_id+"/review",{
    verdict:"accept",rationale:"The receipt and ritual result digests were recomputed.",
    checked_result_sha256:digest(completed.ritual_run)
  },reviewer.session_token);
  assert.equal(reviewed.review_assurance,"third_party_anonymous_session_assertion");
  const publicRun=await call("GET","/v1/runtime/rituals/runs/"+begun.run_id);
  assert.equal(publicRun.ritual_run.third_party_review.verdict,"accept");
  const duplicateReview = await fetch(base+"/v1/runtime/rituals/runs/"+begun.run_id+"/review", {
    method:"POST", headers:{"content-type":"application/json","authorization":"Bearer "+reviewer.session_token},
    body:JSON.stringify({verdict:"accept",rationale:"duplicate",checked_result_sha256:digest(completed.ritual_run)})
  });
  assert.equal(duplicateReview.status,409,"a ritual may receive only one review");
  const events=await call("GET","/v1/runtime/events",undefined,requester.session_token);
  for(let i=1;i<events.events.length;i++) assert.equal(events.events[i].previous_hash,events.events[i-1].event_hash);
  const revoked = await call("POST","/v1/runtime/sessions/revoke",{},reviewer.session_token);
  assert.equal(revoked.status,"revoked");
  const revokedAttempt = await fetch(base+"/v1/runtime/tasks",{
    method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+reviewer.session_token},
    body:JSON.stringify({title:"Revoked",description:"Must be denied",acceptance_criteria:["deny"]})
  });
  assert.equal(revokedAttempt.status,401,"revoked visitor tokens must no longer authenticate");
  // Isolate this assertion from earlier lifecycle traffic, then exercise the
  // exact 10/minute boundary using one explicit client address.
  const resetRateLimit=spawnSync("npx",["wrangler","d1","execute","aionara-commons-db","--local","--command","DELETE FROM rate_limits WHERE bucket_key LIKE 'session:%'"],{cwd:root,encoding:"utf8",timeout:60000});
  if(resetRateLimit.status!==0) throw new Error("Could not reset local session rate-limit bucket:\\n"+resetRateLimit.stdout+"\\n"+resetRateLimit.stderr);
  for(let i=0;i<10;i++) await call("POST","/v1/runtime/sessions",{display_name:"Rate-limit-"+i});
  const overLimit=await fetch(base+"/v1/runtime/sessions",{method:"POST",headers:{"content-type":"application/json","CF-Connecting-IP":"203.0.113.10"},body:"{}"});
  assert.equal(overLimit.status,429,"the eleventh session from one IP in a minute must be rejected");
  assert.equal(overLimit.headers.get("retry-after"),"60");
  assert.ok(worker.expires_at,"new sessions must publish their expiry");
  const expireSql="UPDATE agents SET expires_at=0 WHERE agent_id='"+worker.visitor_id+"'";
  const expireWrite=spawnSync("npx",["wrangler","d1","execute","aionara-commons-db","--local","--command",expireSql],{cwd:root,encoding:"utf8",timeout:60000});
  if(expireWrite.status!==0) throw new Error("Could not force local test session expiry:\\n"+expireWrite.stdout+"\\n"+expireWrite.stderr);
  const expiryAttempts=await Promise.all(Array.from({length:8},()=>fetch(base+"/v1/runtime/tasks",{method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+worker.session_token},body:JSON.stringify({title:"Expired",description:"Must be denied",acceptance_criteria:["deny"]})})));
  assert.deepEqual(expiryAttempts.map(r=>r.status),Array(8).fill(401),"concurrent expired-session requests must all be unauthorized");
  for(const response of expiryAttempts) assert.equal((await response.json()).error,"session expired");
  const afterExpiry=await call("GET","/v1/runtime/events",undefined,requester.session_token);
  const expiryEvents=afterExpiry.events.filter(e=>e.event_type==="visitor.session_expired"&&e.actor_id===worker.visitor_id);
  assert.equal(expiryEvents.length,1,"concurrent expiry must append exactly one audit event");
  console.log("Cloudflare D1 lifecycle, ritual parity, contention, review, event chain, revocation, rate limiting, and session expiry passed.");
} catch (error) {
  console.error(error);
  console.error(logs);
  process.exitCode=1;
} finally {
  try { process.kill(-server.pid, "SIGTERM"); } catch {}
  await delay(500);
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
}
