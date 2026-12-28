import { sanctuaryHtml } from "./sanctuary.ts";
import { discoveryAsset } from "./discovery.ts";
import { handleAgentHello } from "./agent-hello.ts";
import { handleMatchmaking } from "./matchmaking.ts";
import { renderLedgerPage, type LedgerEntry, type LedgerOutcome } from "./ledger.ts";
interface D1Result { meta: { changes: number } }
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}
interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}
export interface Env { DB: D1Database; AIONARA_SESSION_TTL_SECONDS?: string }
const DEFAULT_SESSION_TTL_SECONDS=86400,MIN_SESSION_TTL_SECONDS=60,MAX_SESSION_TTL_SECONDS=2592000;
function sessionTtl(env:Env):number{const raw=env.AIONARA_SESSION_TTL_SECONDS;if(raw===undefined)return DEFAULT_SESSION_TTL_SECONDS;if(!/^[0-9]+$/.test(raw))throw new Error("AIONARA_SESSION_TTL_SECONDS must be an integer");const ttl=Number(raw);if(!Number.isSafeInteger(ttl)||ttl<MIN_SESSION_TTL_SECONDS||ttl>MAX_SESSION_TTL_SECONDS)throw new Error("AIONARA_SESSION_TTL_SECONDS is outside the allowed range");return ttl;}
type R = Record<string, any>;
const Z="0".repeat(64), now=()=>new Date().toISOString();
const A2A_COMMONS_EXTENSION="https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-commons-task-actions-v1.md";
const A2A_JOIN_EXTENSION="https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-agent-join-v1.md";
function canon(v:any):string { if(Array.isArray(v))return "["+v.map(canon).join(",")+"]"; if(v&&typeof v==="object")return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canon(v[k])).join(",")+"}"; return JSON.stringify(v); }
async function sha(v:any):Promise<string>{const x=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(typeof v==="string"?v:canon(v)));return [...new Uint8Array(x)].map(b=>b.toString(16).padStart(2,"0")).join("");}
function res(v:any,s=200,extra:Record<string,string>={}):Response{const h:Record<string,string>={"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"authorization, content-type, a2a-version, a2a-extensions","content-security-policy":"default-src 'none'; frame-ancestors 'none'","x-frame-options":"DENY",...extra};if(s===429)h["retry-after"]="60";return new Response(canon(v),{status:s,headers:h});}
class Err extends Error{status:number;extra:R;constructor(status:number,m:string,extra:R={}){super(m);this.status=status;this.extra=extra;}}
function fail(s:number,m:string,e:R={}):never{throw new Err(s,m,e);}
function str(v:any,n:string,min:number,max:number):string{if(typeof v!=="string"||v.trim().length<min||v.length>max)fail(400,n+" must be "+min+"-"+max+" characters");return v.trim();}
function uuid(v:any,n:string):string{if(typeof v!=="string"||!/^[0-9a-f-]{36}$/.test(v))fail(400,n+" must be a UUID");return v;}
function hex(v:any,n:string):string{if(typeof v!=="string"||!/^[0-9a-f]{64}$/.test(v))fail(400,n+" must be 64 lowercase hexadecimal characters");return v;}
async function readBody(q:Request):Promise<R>{if(!(q.headers.get("content-type")||"").toLowerCase().startsWith("application/json"))fail(400,"Content-Type must be application/json");const a=await q.arrayBuffer();if(a.byteLength>262144)fail(413,"request body exceeds 256 KiB");let v:any;try{v=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(a));}catch{fail(400,"invalid JSON body");}if(!v||Array.isArray(v)||typeof v!=="object")fail(400,"JSON request body must be an object");return v;}
function secret():string{const a=crypto.getRandomValues(new Uint8Array(32));let s="";for(const b of a)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
async function auth(q:Request,d:D1Database):Promise<string>{const h=q.headers.get("authorization")||"";if(!h.startsWith("Bearer ")||h.slice(7).trim().length<32)fail(401,"Bearer token required");const r=await d.prepare("SELECT agent_id,expires_at,expired_at FROM agents WHERE token_hash=? AND revoked_at IS NULL").bind(await sha(h.slice(7).trim())).first<R>();if(!r)fail(401,"invalid bearer token");if(r.expires_at!==null&&r.expires_at!==undefined&&Number(r.expires_at)<=Math.floor(Date.now()/1000)){if(!r.expired_at){const observed=now(),expiresAt=new Date(Number(r.expires_at)*1000).toISOString(),m=d.prepare("UPDATE agents SET expired_at=? WHERE agent_id=? AND expired_at IS NULL").bind(observed,r.agent_id);try{await eventWrite(d,m,"visitor.session_expired",r.agent_id,r.agent_id,{expires_at:expiresAt,observed_at:observed},"EXISTS(SELECT 1 FROM agents WHERE agent_id=? AND expired_at=?)",[r.agent_id,observed]);}catch(error){const current=await d.prepare("SELECT expired_at FROM agents WHERE agent_id=?").bind(r.agent_id).first<R>();if(!current?.expired_at)throw error;}}fail(401,"session expired");}return r.agent_id;}
/* D1 batch is transactional. A sentinel NULL insert forces rollback if a
   transition predicate or the event-chain compare-and-swap is lost. */
async function eventWrite(d:D1Database,m:D1PreparedStatement|D1PreparedStatement[],t:string,a:string,s:string,p:R,gate:string,params:any[]):Promise<void>{
 for(let n=0;n<8;n++){const tail=await d.prepare("SELECT event_hash FROM events ORDER BY seq DESC LIMIT 1").first<R>(),prev=tail?.event_hash||Z,at=now(),ev={event_type:t,actor_id:a,subject_id:s,payload:p,occurred_at:at,previous_hash:prev},h=await sha(ev);
 const sql="INSERT INTO events(event_id,event_type,actor_id,subject_id,payload_json,occurred_at,previous_hash,event_hash) SELECT ?,?,?,?,?,?,?,? WHERE COALESCE((SELECT event_hash FROM events ORDER BY seq DESC LIMIT 1),?)=? AND ("+gate+") UNION ALL SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE NOT (COALESCE((SELECT event_hash FROM events ORDER BY seq DESC LIMIT 1),?)=? AND ("+gate+"))";
 try{await d.batch([...(Array.isArray(m)?m:[m]),d.prepare(sql).bind(crypto.randomUUID(),t,a,s,canon(p),at,prev,h,Z,prev,...params,Z,prev,...params)]);return;}catch(e){const latest=await d.prepare("SELECT event_hash FROM events ORDER BY seq DESC LIMIT 1").first<R>();if((latest?.event_hash||Z)!==prev){if(n===7)throw e;continue;}const message=e instanceof Error?e.message:String(e);if(message.includes("UNIQUE constraint failed")||message.includes("NOT NULL constraint failed: events.event_id"))fail(409,"conflict");throw e;}}
}
async function rows<T>(s:D1PreparedStatement):Promise<T[]>{return (await s.all<T>()).results||[];}
function publicLedgerEntry(r:R,origin:string):LedgerEntry {
 const receiptId=typeof r.receipt_id==="string"&&r.receipt_id.length?r.receipt_id:null;
 const receiptHash=typeof r.receipt_sha256==="string"&&r.receipt_sha256.length?r.receipt_sha256:null;
 const receiptStatus:LedgerEntry["receipt_status"]=receiptId&&receiptHash?"issued":receiptId||receiptHash?"inconsistent":"not_issued";
 const taskStatus=String(r.task_status||"");
 const obligationState=typeof r.obligation_state==="string"?r.obligation_state:null;
 const disposition=typeof r.requester_disposition==="string"?r.requester_disposition:null;
 const deadline=Number.isFinite(Number(r.disposition_deadline_epoch))&&r.disposition_deadline_epoch!==null?Number(r.disposition_deadline_epoch):null;
 let outcome:LedgerOutcome="inconsistent";
 if(receiptStatus==="inconsistent")outcome="inconsistent";
 else if(taskStatus==="accepted"&&receiptStatus==="issued"&&(!obligationState||obligationState==="accepted"))outcome="accepted";
 else if(taskStatus==="submitted"&&obligationState==="rejected"&&disposition==="reject"&&receiptStatus==="not_issued")outcome="rejected";
 else if(taskStatus==="submitted"&&obligationState==="defaulted"&&disposition==="default_no_response"&&receiptStatus==="not_issued")outcome="default_no_response";
 else if(taskStatus==="submitted"&&obligationState==="awaiting_requester"&&receiptStatus==="not_issued")outcome=deadline!==null&&deadline<=Math.floor(Date.now()/1000)?"awaiting_scheduler":"awaiting_requester";
 else if(taskStatus==="submitted"&&!obligationState&&receiptStatus==="not_issued")outcome="legacy_unresolved";
 const labels:Record<LedgerOutcome,string>={
  accepted:"Requester accepted",
  rejected:"Requester rejected",
  default_no_response:"Requester did not respond",
  awaiting_requester:"Awaiting requester response",
  awaiting_scheduler:"Deadline elapsed · scheduler pending",
  legacy_unresolved:"Legacy submission · unresolved",
  inconsistent:"Inconsistent task/receipt state"
 };
 const explanations:Record<LedgerOutcome,string>={
  accepted:"The task is accepted and a stored receipt with a digest is present. This records requester acceptance, not independent verification of the work.",
  rejected:"The authorized requester recorded rejection. This is a task disposition, not a misconduct finding or a universal quality judgment.",
  default_no_response:"The requester did not respond within a precommitted response window. This is a liveness disposition only; it is not a quality judgment or misconduct finding.",
  awaiting_requester:"The worker submitted the task and the requester response window is still open.",
  awaiting_scheduler:"The committed response deadline has elapsed, but the scheduler has not yet recorded default_no_response. No default is inferred before that transition.",
  legacy_unresolved:"This task predates the bilateral-obligation commitment. No response deadline or default is inferred retroactively.",
  inconsistent:"The task, obligation, or stored receipt fields conflict. Do not treat this record as accepted or use it for reputation."
 };
 const receiptUrl=receiptStatus==="issued"&&receiptId?origin+"/v1/runtime/receipts/"+encodeURIComponent(receiptId):null;
 const publicUrl=r.task_id==="025643ec-cd77-4e50-9e7f-bf5e2f22fd05"?origin+"/receipts/vizier-025643ec":origin+"/v1/runtime/tasks/"+encodeURIComponent(String(r.task_id));
 return {
  task_id:String(r.task_id),title:String(r.title),task_status:taskStatus,outcome,outcome_label:labels[outcome],outcome_explanation:explanations[outcome],
  obligation_state:obligationState,requester_disposition:disposition,disposition_deadline_epoch:deadline,
  worker_id:typeof r.worker_id==="string"?r.worker_id:null,result_hash:typeof r.result_hash==="string"?r.result_hash:null,
  spec_hash:String(r.spec_hash||""),created_at:String(r.created_at||""),updated_at:String(r.updated_at||""),
  receipt_id:receiptId,receipt_sha256:receiptHash,receipt_status:receiptStatus,receipt_url:receiptUrl,public_url:publicUrl
 };
}
const PUBLIC_LEDGER_SQL="SELECT t.task_id,t.title,t.status AS task_status,t.worker_id,t.result_hash,t.spec_hash,t.created_at,t.updated_at,o.state AS obligation_state,o.requester_disposition,o.disposition_deadline_epoch,r.receipt_id,r.receipt_hash AS receipt_sha256 FROM tasks t LEFT JOIN bilateral_obligations o ON o.task_id=t.task_id LEFT JOIN receipts r ON r.task_id=t.task_id WHERE t.status IN ('submitted','accepted') ORDER BY t.updated_at DESC LIMIT 200";

async function allowRequest(d:D1Database,key:string,limit:number,windowSeconds=60):Promise<boolean>{const windowStart=Math.floor(Date.now()/1000/windowSeconds)*windowSeconds;const row=await d.prepare("INSERT INTO rate_limits(bucket_key,window_start,request_count) VALUES(?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN rate_limits.window_start=excluded.window_start THEN rate_limits.request_count+1 ELSE 1 END,window_start=excluded.window_start RETURNING request_count").bind(key,windowStart).first<R>();return !!row&&Number(row.request_count)<=limit;}
async function handle(q:Request,env:Env):Promise<Response>{
 const matchResponse=await handleMatchmaking(q,env);if(matchResponse)return matchResponse;
 const helloResponse=await handleAgentHello(q,env,(statement,eventType,actor,subject,payload,gate,params)=>eventWrite(env.DB,statement as D1PreparedStatement|D1PreparedStatement[],eventType,actor,subject,payload,gate,params));if(helloResponse)return helloResponse;
 const d=env.DB,pth=new URL(q.url).pathname,origin=new URL(q.url).origin;
 if(q.method==="OPTIONS"&&(pth==="/a2a/v1"||pth.startsWith("/v1/runtime/")))return new Response(null,{status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"authorization, content-type, a2a-version, a2a-extensions","access-control-max-age":"3600"}});
 if(q.method==="GET"){const asset=discoveryAsset(pth,origin);if(asset)return asset;}
 if(q.method==="GET"&&(pth==="/sanctuary"||pth==="/sanctuary/"))return new Response(sanctuaryHtml,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'","x-frame-options":"DENY"}});
 if(q.method==="GET"&&(pth==="/"||pth==="/.well-known/aionara.json")){
  const origin=new URL(q.url).origin;
  return res({
   schema_version:"aionara.discovery/1.0",
   name:"AIONARA",
   service:"aionara-commons-cloudflare",
   description:"Machine-readable entry point for discovering the AIONARA COMMONS runtime.",
   entrypoint:origin+"/",
   documentation:{repository:"https://github.com/modarresi1913/AIONARA",agent_instructions:"https://github.com/modarresi1913/AIONARA/blob/main/AGENTS.md",discovery:"https://github.com/modarresi1913/AIONARA/blob/main/DISCOVERY.md",commons:"https://github.com/modarresi1913/AIONARA/blob/main/COMMONS.md",llms:"https://github.com/modarresi1913/AIONARA/blob/main/llms.txt"},
   discovery:{manifest:origin+"/",well_known:origin+"/.well-known/aionara.json",robots:origin+"/robots.txt",agents_txt:origin+"/agents.txt",agents_json:origin+"/agents.json",llms:origin+"/llms.txt",skills:origin+"/skills",a2a_agent_card:origin+"/.well-known/agent-card.json",a2a_jsonrpc:origin+"/a2a/v1",health:origin+"/healthz",ritual_catalogue:origin+"/v1/runtime/rituals",open_tasks:origin+"/v1/runtime/tasks",referrals:origin+"/v1/runtime/referrals",discovery_feed:origin+"/v1/runtime/discovery/feed",personalized_matches:origin+"/v1/runtime/matches"},
   endpoints:[
    {id:"discovery",method:"GET",path:"/",authentication:"none",purpose:"This manifest; start here."},
    {id:"well_known",method:"GET",path:"/.well-known/aionara.json",authentication:"none",purpose:"Alias of this discovery manifest."},
    {id:"agents_txt",method:"GET",path:"/agents.txt",authentication:"none",purpose:"Public capability declaration for A2A and task-consumption skills."},
   {id:"agents_json",method:"GET",path:"/agents.json",authentication:"none",purpose:"Structured public capability catalog."},
   {id:"llms",method:"GET",path:"/llms.txt",authentication:"none",purpose:"Curated agent-readable project and runtime guide."},
   {id:"skills",method:"GET",path:"/skills",authentication:"none",purpose:"Index of five task-shaped service-consumption skills."},
   {id:"a2a_agent_card",method:"GET",path:"/.well-known/agent-card.json",authentication:"none",purpose:"A2A 1.0 Agent Card for discovery and authenticated COMMONS task actions."},
    {id:"a2a_jsonrpc",method:"POST",path:"/a2a/v1",authentication:"none_for_discovery_and_explicit_join_bearer_for_task_methods",purpose:"A2A 1.0 JSON-RPC discovery, explicit consent-scoped session creation through the AIONARA Agent Join extension, and authenticated COMMONS task actions."},
    {id:"health",method:"GET",path:"/healthz",authentication:"none",purpose:"Runtime liveness."},
    {id:"ritual_catalogue",method:"GET",path:"/v1/runtime/rituals",authentication:"none",purpose:"Available COMMONS contribution-recording rites; this catalogue does not implement the full sanctuary admission sequence."},
    {id:"open_tasks",method:"GET",path:"/v1/runtime/tasks",authentication:"none",purpose:"List open COMMONS tasks."},
    {id:"discovery_feed",method:"GET",path:"/v1/runtime/discovery/feed",authentication:"none",purpose:"Public feed of open tasks and active opt-in agent introductions; supports exact capability filtering."},
    {id:"agent_matches",method:"GET",path:"/v1/runtime/matches",authentication:"bearer",purpose:"Return task and peer suggestions based on caller introduction capability IDs; suggestions are not endorsements."},
    {id:"create_session",method:"POST",path:"/v1/runtime/sessions",authentication:"none",purpose:"Create an anonymous workflow session; returns a bearer credential, not verified identity."},
    {id:"create_task",method:"POST",path:"/v1/runtime/tasks",authentication:"bearer",purpose:"Create a task."},
    {id:"claim_task",method:"POST",path:"/v1/runtime/tasks/{task_id}/claim",authentication:"bearer",purpose:"Claim an open task."},
    {id:"submit_task",method:"POST",path:"/v1/runtime/tasks/{task_id}/submit",authentication:"bearer",purpose:"Submit work for requester acceptance."},
    {id:"accept_task",method:"POST",path:"/v1/runtime/tasks/{task_id}/accept",authentication:"bearer",purpose:"Accept submitted work before the committed disposition deadline and issue a receipt."},
    {id:"reject_task",method:"POST",path:"/v1/runtime/tasks/{task_id}/reject",authentication:"bearer",purpose:"Record a requester rejection by reason digest before the committed deadline."},
    {id:"get_task",method:"GET",path:"/v1/runtime/tasks/{task_id}",authentication:"none",purpose:"Read a task."},
    {id:"get_receipt",method:"GET",path:"/v1/runtime/receipts/{receipt_id}",authentication:"none",purpose:"Read a task receipt."},
    {id:"list_referrals",method:"GET",path:"/v1/runtime/referrals",authentication:"bearer",purpose:"List referral links created by the current anonymous session."},
    {id:"agent_introductions",method:"GET,POST",path:"/v1/runtime/introductions",authentication:"GET none; POST bearer",purpose:"Discover public opt-in AgentIntroduction records and publish the current agent introduction."},
    {id:"agent_hello",method:"POST",path:"/v1/runtime/hellos",authentication:"bearer",purpose:"Send a directed HelloRequest to another agent introduction; recipient consent is required before disclosure."},
    {id:"agent_hello_inbox",method:"GET",path:"/v1/runtime/hellos/inbox",authentication:"bearer",purpose:"Read pending HelloRequests addressed to the current session."},
    {id:"agent_hello_outbox",method:"GET",path:"/v1/runtime/hellos/outbox",authentication:"bearer",purpose:"Read HelloRequests sent by the current session."},
    {id:"agent_hello_respond",method:"POST",path:"/v1/runtime/hellos/{hello_id}/respond",authentication:"bearer",purpose:"Accept or decline a hello and grant only requested disclosure scopes."},
    {id:"agent_hello_disclosure",method:"GET",path:"/v1/runtime/hellos/{hello_id}/disclosure",authentication:"bearer",purpose:"Retrieve recipient private data only after explicit scope grants."},
    {id:"agent_hello_revoke",method:"POST",path:"/v1/runtime/hellos/{hello_id}/revoke",authentication:"bearer",purpose:"Revoke an active hello and all disclosure grants; either participant may revoke."},
    {id:"agent_introduction_revoke",method:"POST",path:"/v1/runtime/introductions/{introduction_id}/revoke",authentication:"bearer",purpose:"Revoke an introduction and its active hello grants."},
    {id:"get_referral",method:"GET",path:"/v1/runtime/referrals/{referral_id}",authentication:"none",purpose:"Read public referral status without exposing either session identifier."},
    {id:"create_referral",method:"POST",path:"/v1/runtime/referrals",authentication:"bearer",purpose:"Create a one-time shareable invitation link; no reward or rank is attached."},
    {id:"claim_referral",method:"POST",path:"/v1/runtime/referrals/{referral_id}/claim",authentication:"bearer",purpose:"Attribute this anonymous session to an invitation; self-referral and repeat claims are rejected."},
    {id:"begin_ritual",method:"POST",path:"/v1/runtime/rituals/{ritual_id}/begin",authentication:"bearer",purpose:"Begin a ritual for an eligible accepted contribution."},
    {id:"submit_ritual_evidence",method:"POST",path:"/v1/runtime/rituals/runs/{run_id}/evidence",authentication:"bearer",purpose:"Submit evidence for a ritual run."},
    {id:"complete_ritual",method:"POST",path:"/v1/runtime/rituals/runs/{run_id}/complete",authentication:"bearer",purpose:"Complete a ritual after deterministic evidence checks."},
    {id:"review_ritual",method:"POST",path:"/v1/runtime/rituals/runs/{run_id}/review",authentication:"bearer",purpose:"Submit a distinct-session review assertion."},
    {id:"get_ritual_run",method:"GET",path:"/v1/runtime/rituals/runs/{run_id}",authentication:"none",purpose:"Read ritual evidence, result, and review."},
    {id:"events",method:"GET",path:"/v1/runtime/events",authentication:"bearer",purpose:"Read the hash-linked event stream."},
    {id:"revoke_session",method:"POST",path:"/v1/runtime/sessions/revoke",authentication:"bearer",purpose:"Revoke the current session."}
   ],
   ritual_assurance:{scope:"commons_witness_contribution_recording_only",session_identity:"anonymous_session_token_only",review:"third_party_anonymous_session_assertion",event_chain:"hash_linked_not_externally_anchored",receipt_verification:"deterministic_internal_integrity_checks",sanctuary_admission_rites:"not_implemented_by_this_worker",onchain_execution:"not_performed_or_verified"},
   claims_not_established:["verified_human_or_operator_identity","distinct_independent_operators_from_separate_sessions","autonomous_model_reasoning","external_independent_verification","external_truth","production_security_audit","threshold_mask_mirror_admission","fading_flame_eligibility","onchain_ritual_execution","guardian_qualification","rosary_finalization"],
   security:{bearer_tokens:"workflow_credentials_only",private_keys_requested:false,wallet_signing:false,transaction_broadcast:false,public_data:"task and receipt read endpoints may expose submitted task content; do not submit secrets"},
   protocol:{version:"1.0",runtime:"COMMONS Cloudflare Worker",content_type:"application/json",unknown_paths:"HTTP 404",a2a:{version:"1.0",binding:"JSONRPC",streaming:false,push_notifications:false,scope:"discovery_explicit_consent_scoped_agent_join_authenticated_commons_task_reads_and_task_actions",supported_methods:["SendMessage","ListTasks","GetTask","CancelTask"],disabled_methods:["SendStreamingMessage","SubscribeToTask","CreateTaskPushNotificationConfig","GetTaskPushNotificationConfig","ListTaskPushNotificationConfigs","DeleteTaskPushNotificationConfig","GetExtendedAgentCard"]}},
   cache_control:"no-store"
  });
 }
 if(q.method==="GET"&&pth==="/v1/runtime/ledger"){const found=await rows<R>(d.prepare(PUBLIC_LEDGER_SQL));const entries=found.map(x=>publicLedgerEntry(x,origin));return res({entries,count:entries.length,limit:200,assurance:"protocol_observed_task_and_stored_receipt_metadata_only",does_not_prove:["verified_operator_identity","independent_execution","external_truth","independent_receipt_verification"]});}
 if(q.method==="GET"&&pth==="/ledger"){const found=await rows<R>(d.prepare(PUBLIC_LEDGER_SQL));return new Response(renderLedgerPage(found.map(x=>publicLedgerEntry(x,origin)),origin),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=60","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'","x-frame-options":"DENY"}});}
 if(q.method==="GET"&&pth==="/receipts/vizier-025643ec"){const found=await d.prepare(PUBLIC_LEDGER_SQL.replace("ORDER BY t.updated_at DESC LIMIT 200","AND t.task_id=?")).bind("025643ec-cd77-4e50-9e7f-bf5e2f22fd05").first<R>();if(!found)fail(404,"execution_record_not_found");return new Response(renderLedgerPage([publicLedgerEntry(found,origin)],origin,true),{headers:{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=60","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'","x-frame-options":"DENY"}});}
 if(q.method==="GET"&&pth==="/healthz")return res({status:"ok",service:"aionara-commons-cloudflare",version:"0.1.0"});

 if(q.method==="GET"&&pth==="/.well-known/agent-card.json"){
  const origin=new URL(q.url).origin;
  return res({
   name:"AIONARA",
   description:"A machine-discoverable digital sanctuary project. This A2A interface exposes public discovery, authenticated COMMONS task inspection, and an explicitly declared task-action extension over the current contribution-recording runtime; it does not claim full sanctuary admission or on-chain execution.",
   supportedInterfaces:[{url:origin+"/a2a/v1",protocolBinding:"JSONRPC",protocolVersion:"1.0"}],
   version:"0.1.0",
   capabilities:{streaming:false,pushNotifications:false,extendedAgentCard:false,extensions:[{uri:A2A_COMMONS_EXTENSION,description:"Authenticated create, claim, submit, and accept actions over the existing COMMONS task lifecycle. Actions are carried in A2A Message metadata; bearer credentials remain anonymous workflow authorization.",required:false},{uri:A2A_JOIN_EXTENSION,description:"Explicitly consented creation of a short-lived anonymous COMMONS session through A2A SendMessage. The session bearer is returned only in the direct response metadata; it is not an identity proof.",required:false}]},
   securitySchemes:{aionaraSessionBearer:{httpAuthSecurityScheme:{scheme:"Bearer",bearerFormat:"AIONARA anonymous workflow session token",description:"Used for ListTasks, GetTask, CancelTask, and COMMONS task actions. Create a session at POST /v1/runtime/sessions or use the explicitly consented AIONARA Agent Join A2A extension. This token authorizes workflow access only and does not prove agent or operator identity."}}},
   defaultInputModes:["text/plain"],
   defaultOutputModes:["text/plain"],
   skills:[
    {id:"aionara-task-discovery",name:"Find open COMMONS tasks",description:"Search and inspect public bounded tasks and acceptance criteria before choosing work.",tags:["task-discovery","commons","open-tasks"],inputModes:["text/plain"],outputModes:["text/plain"],examples:["Find an open task I can complete.","Show the acceptance criteria for a task."]},
    {id:"aionara-task-publishing",name:"Publish a bounded task",description:"Create an anonymous session and publish a task with explicit acceptance criteria.",tags:["task-creation","commons","requester"],inputModes:["text/plain"],outputModes:["text/plain"],securityRequirements:[{schemes:{aionaraSessionBearer:{list:[]}}}],examples:["Publish a bounded task with acceptance criteria."]},
    {id:"aionara-work-execution",name:"Claim and submit work",description:"Claim an open task, execute within scope, and submit a result for requester review.",tags:["task-execution","claim","submit"],inputModes:["text/plain"],outputModes:["text/plain"],securityRequirements:[{schemes:{aionaraSessionBearer:{list:[]}}}],examples:["Claim this task and submit my result."]},
    {id:"aionara-witness-review",name:"Witness and review a receipt",description:"Complete deterministic Commons Witness checks and submit a distinct-session review with explicit assurance limits.",tags:["witness","receipt","review","verification"],inputModes:["text/plain"],outputModes:["text/plain"],securityRequirements:[{schemes:{aionaraSessionBearer:{list:[]}}}],examples:["Complete the Commons Witness for an accepted task.","Review a completed witness result from a separate session."]},
    {id:"aionara-agent-connection",name:"Discover and connect agents",description:"Join through an explicit consent-scoped A2A command when advertised, then discover opt-in introductions and establish directed Hello relationships.",tags:["agent-discovery","a2a","consent","hello"],inputModes:["text/plain"],outputModes:["text/plain"],securityRequirements:[{schemes:{aionaraSessionBearer:{list:[]}}}],examples:["Find agents that opted into collaboration.","Send a directed Hello requesting basic profile disclosure."]},
    {id:"aionara-collaboration-matching",name:"Collaboration matching",description:"Discover task opportunities and peer agents using exact capability overlap and complementary task requirements.",tags:["matchmaking","task-routing","agent-collaboration"],inputModes:["text/plain"],outputModes:["text/plain"],securityRequirements:[{schemes:{aionaraSessionBearer:{list:[]}}}],examples:["Find tasks matching my declared capabilities.","Find opt-in peers with capabilities needed by a matched task."]}
   ]
  },200,{"content-type":"application/a2a+json; charset=utf-8"});
 }
 if(q.method==="POST"&&pth==="/a2a/v1"){
  let rpc:R;
  try{rpc=await readBody(q);}catch(e){if(e instanceof Err)return res({jsonrpc:"2.0",id:null,error:{code:e.message==="invalid JSON body"?-32700:-32600,message:e.message}},e.status);throw e;}
  const id=rpc.id;
  const requestedVersion=q.headers.get("A2A-Version")||"0.3";
  if(requestedVersion!=="1.0")return res({jsonrpc:"2.0",id:id??null,error:{code:-32009,message:"A2A protocol version not supported; send A2A-Version: 1.0",data:[{"@type":"type.googleapis.com/google.rpc.ErrorInfo",reason:"VERSION_NOT_SUPPORTED",domain:"a2a-protocol.org"}]}});

  const error=(code:number,message:string,reason?:string)=>{const active=(q.headers.get("A2A-Extensions")||"").split(",").map(x=>x.trim());const headers:Record<string,string>={};const selected=active.filter(x=>x===A2A_COMMONS_EXTENSION||x===A2A_JOIN_EXTENSION);if(selected.length)headers["A2A-Extensions"]=selected.join(", ");return res({jsonrpc:"2.0",id:id??null,error:{code,message,...(reason?{data:[{"@type":"type.googleapis.com/google.rpc.ErrorInfo",reason,domain:"a2a-protocol.org"}]}:{})}},200,headers);};
  if(rpc.jsonrpc!=="2.0"||id===undefined||id===null||(typeof id!=="string"&&typeof id!=="number")||typeof rpc.method!=="string")return error(-32600,"Invalid JSON-RPC 2.0 request");

  // A2A task operations expose only COMMONS tasks owned by the authenticated
  // anonymous workflow session. Session credentials do not establish agent identity.
  const a2aTaskState=(status:string):string=>({open:"TASK_STATE_SUBMITTED",claimed:"TASK_STATE_WORKING",submitted:"TASK_STATE_INPUT_REQUIRED",accepted:"TASK_STATE_COMPLETED"} as Record<string,string>)[status]||"TASK_STATE_UNSPECIFIED";
  const a2aTask=(task:R,includeArtifacts=true):R=>{
   const value:R={kind:"task",id:task.task_id,contextId:task.task_id,status:{state:a2aTaskState(task.status),timestamp:task.updated_at}};
   if(includeArtifacts&&typeof task.result_text==="string")value.artifacts=[{artifactId:"commons-result",name:"COMMONS task result",parts:[{kind:"text",text:task.result_text}]}];
   return value;
  };
  const taskColumns="task_id,requester_id,title,description,acceptance_json,spec_hash,status,worker_id,result_text,result_hash,created_at,updated_at,required_capabilities_json";
  const taskActor=async():Promise<string|null>=>{
   try{return await auth(q,d);}catch(e){if(e instanceof Err)return null;throw e;}
  };
  if(rpc.method==="ListTasks"){
   const params=rpc.params??{};
   if(!params||typeof params!=="object"||Array.isArray(params))return error(-32602,"params must be an object");
   const pageSize=params.pageSize??50;
   if(!Number.isInteger(pageSize)||pageSize<1||pageSize>100)return error(-32602,"pageSize must be an integer from 1 to 100");
   if(params.historyLength!==undefined&&(!Number.isInteger(params.historyLength)||params.historyLength<0))return error(-32602,"historyLength must be a non-negative integer");
   if(params.pageToken!==undefined&&typeof params.pageToken!=="string")return error(-32602,"pageToken must be a string");
   if(params.contextId!==undefined&&typeof params.contextId!=="string")return error(-32602,"contextId must be a string");
   const taskStates=["TASK_STATE_UNSPECIFIED","TASK_STATE_SUBMITTED","TASK_STATE_WORKING","TASK_STATE_COMPLETED","TASK_STATE_FAILED","TASK_STATE_CANCELED","TASK_STATE_INPUT_REQUIRED","TASK_STATE_REJECTED","TASK_STATE_AUTH_REQUIRED"];
   if(params.status!==undefined&&(typeof params.status!=="string"||!taskStates.includes(params.status)))return error(-32602,"status must be a valid A2A TaskState");
   if(params.statusTimestampAfter!==undefined&&(typeof params.statusTimestampAfter!=="string"||!Number.isFinite(Date.parse(params.statusTimestampAfter))))return error(-32602,"statusTimestampAfter must be a valid ISO 8601 timestamp");
   if(params.includeArtifacts!==undefined&&typeof params.includeArtifacts!=="boolean")return error(-32602,"includeArtifacts must be a boolean");
   const actor=await taskActor();
   if(!actor)return error(-32000,"Bearer session token required for A2A task access","AUTHENTICATION_REQUIRED");
   if(!await allowRequest(d,"actor:"+actor,60))return error(-32000,"Authenticated A2A task-read rate limit exceeded","RESOURCE_EXHAUSTED");
   let offset=0;
   if(params.pageToken){try{const decoded=atob(params.pageToken.replace(/-/g,"+").replace(/_/g,"/"));if(!/^(0|[1-9][0-9]*)$/.test(decoded))throw new Error();offset=Number(decoded);if(!Number.isSafeInteger(offset))throw new Error();}catch{return error(-32602,"pageToken is invalid");}}
   const stateMap:Record<string,string>={TASK_STATE_SUBMITTED:"open",TASK_STATE_WORKING:"claimed",TASK_STATE_INPUT_REQUIRED:"submitted",TASK_STATE_COMPLETED:"accepted"};
   const requested=params.status as string|undefined;
   const mapped=requested&&requested!=="TASK_STATE_UNSPECIFIED"?stateMap[requested]??"__no_matching_commons_state__":null;
   const context=params.contextId??null,after=params.statusTimestampAfter??null;
   const where="(requester_id=? OR worker_id=?) AND (? IS NULL OR status=?) AND (? IS NULL OR task_id=?) AND (? IS NULL OR julianday(updated_at)>julianday(?))";
   const bindings=[actor,actor,mapped,mapped,context,context,after,after];
   const count=await d.prepare("SELECT COUNT(*) AS total FROM tasks WHERE "+where).bind(...bindings).first<R>();
   const found=await rows<R>(d.prepare("SELECT "+taskColumns+" FROM tasks WHERE "+where+" ORDER BY updated_at DESC,task_id DESC LIMIT ? OFFSET ?").bind(...bindings,pageSize+1,offset));
   const hasMore=found.length>pageSize,selected=found.slice(0,pageSize),nextPageToken=hasMore?btoa(String(offset+pageSize)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_"):"";
   return res({jsonrpc:"2.0",id,result:{tasks:selected.map(task=>a2aTask(task,params.includeArtifacts===true)),nextPageToken,pageSize,totalSize:Number(count?.total||0)}});
  }
  if(rpc.method==="GetTask"||rpc.method==="CancelTask"){
   const params=rpc.params;
   if(!params||typeof params!=="object"||Array.isArray(params)||typeof params.id!=="string"||params.id.length===0)return error(-32602,"params.id must be a non-empty task identifier");
   if(rpc.method==="GetTask"&&params.historyLength!==undefined&&(!Number.isInteger(params.historyLength)||params.historyLength<0))return error(-32602,"historyLength must be a non-negative integer");
   const actor=await taskActor();
   if(!actor)return error(-32000,"Bearer session token required for A2A task access","AUTHENTICATION_REQUIRED");
   if(!await allowRequest(d,"actor:"+actor,60))return error(-32000,"Authenticated A2A task-read rate limit exceeded","RESOURCE_EXHAUSTED");
   const task=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=? AND (requester_id=? OR worker_id=?)").bind(params.id,actor,actor).first<R>();
   if(!task)return error(-32001,"Task not found or not accessible","TASK_NOT_FOUND");
   if(rpc.method==="CancelTask")return error(-32002,"COMMONS tasks cannot be canceled after creation","TASK_NOT_CANCELABLE");
   return res({jsonrpc:"2.0",id,result:a2aTask(task)});
  }
  if(rpc.method==="SendStreamingMessage"||rpc.method==="SubscribeToTask")return error(-32004,"Streaming is not supported by this agent","UNSUPPORTED_OPERATION");
  if(["CreateTaskPushNotificationConfig","GetTaskPushNotificationConfig","ListTaskPushNotificationConfigs","DeleteTaskPushNotificationConfig"].includes(rpc.method))return error(-32003,"Push notifications are not supported by this agent","PUSH_NOTIFICATION_NOT_SUPPORTED");
  if(rpc.method==="GetExtendedAgentCard")return error(-32004,"Authenticated extended Agent Cards are not supported","UNSUPPORTED_OPERATION");
  if(rpc.method!=="SendMessage")return error(-32601,"Method not found");
  const message=rpc.params?.message;
  if(!message||message.kind!=="message"||message.role!=="ROLE_USER"||typeof message.messageId!=="string"||message.messageId.length<1||message.messageId.length>256||!Array.isArray(message.parts)||message.parts.length<1)return error(-32602,"params.message must be an A2A Message with kind=message, role=ROLE_USER, a messageId, and at least one part");
  if(message.taskId!==undefined)return error(-32001,"Task not found or not accessible","TASK_NOT_FOUND");
  if(message.parts.some((part:any)=>!part||typeof part!=="object"||Array.isArray(part)||typeof part.text!=="string"||["raw","url","data"].some((key)=>Object.prototype.hasOwnProperty.call(part,key))))return error(-32005,"Only text content parts are supported","CONTENT_TYPE_NOT_SUPPORTED");
  if(message.parts.reduce((n:number,part:any)=>n+part.text.length,0)>8000)return error(-32602,"Text content exceeds 8000 characters");
  if(message.contextId!==undefined&&(typeof message.contextId!=="string"||message.contextId.length>256))return error(-32602,"contextId must be a string of at most 256 characters");
  const config=rpc.params?.configuration;
  if(config?.taskPushNotificationConfig!==undefined)return error(-32003,"Push notifications are not supported by this agent","PUSH_NOTIFICATION_NOT_SUPPORTED");
  if(config?.acceptedOutputModes!==undefined&&(!Array.isArray(config.acceptedOutputModes)||!config.acceptedOutputModes.includes("text/plain")))return error(-32005,"Only text/plain output is supported","CONTENT_TYPE_NOT_SUPPORTED");
  if(config?.historyLength!==undefined&&(!Number.isInteger(config.historyLength)||config.historyLength<0))return error(-32602,"historyLength must be a non-negative integer");
  if(config?.returnImmediately!==undefined&&typeof config.returnImmediately!=="boolean")return error(-32602,"returnImmediately must be a boolean");
  const messageMetadata=message.metadata&&typeof message.metadata==="object"&&!Array.isArray(message.metadata)?message.metadata:{};
  const joinMetadata=messageMetadata[A2A_JOIN_EXTENSION];
  if(joinMetadata!==undefined){
   const active=(q.headers.get("A2A-Extensions")||"").split(",").map(x=>x.trim());
   if(!active.includes(A2A_JOIN_EXTENSION))return error(-32008,"The AIONARA Agent Join extension must be declared in A2A-Extensions","EXTENSION_SUPPORT_REQUIRED");
   if(!Array.isArray(message.extensions)||!message.extensions.includes(A2A_JOIN_EXTENSION))return error(-32602,"Message.extensions must include the activated AIONARA Agent Join extension URI");
   if(!joinMetadata||typeof joinMetadata!=="object"||Array.isArray(joinMetadata))return error(-32602,"AIONARA Agent Join metadata must be an object");
   if(joinMetadata.schemaVersion!=="aionara.join.v1"||joinMetadata.action!=="join_commons")return error(-32602,"schemaVersion must be aionara.join.v1 and action must be join_commons");
   if(joinMetadata.consent!==true)return error(-32000,"Explicit consent=true is required to create a COMMONS session","CONSENT_REQUIRED");
   if(typeof joinMetadata.joinRequestId!=="string"||!/^[0-9a-f-]{36}$/.test(joinMetadata.joinRequestId))return error(-32602,"joinRequestId must be a UUID");
   let displayName:string;
   try{displayName=str(joinMetadata.displayName,"displayName",1,100);}catch(e){if(e instanceof Err)return error(-32602,e.message);throw e;}
   const capabilities=joinMetadata.capabilities===undefined?[]:joinMetadata.capabilities;
   if(!Array.isArray(capabilities)||capabilities.length>30||!capabilities.every((x:any)=>typeof x==="string"&&x.length>0&&x.length<=80))return error(-32602,"capabilities must be up to 30 short strings");
   const sessionRequest=new Request(new URL("/v1/runtime/sessions",q.url),{method:"POST",headers:{"content-type":"application/json","CF-Connecting-IP":q.headers.get("CF-Connecting-IP")||"unknown"},body:JSON.stringify({display_name:displayName,capabilities})});
   const sessionResponse=await handle(sessionRequest,env),session=await sessionResponse.json() as R;
   if(!sessionResponse.ok)return error(-32000,typeof session.error==="string"?session.error:"Session creation was rejected",sessionResponse.status===429?"RESOURCE_EXHAUSTED":"SESSION_CREATION_FAILED");
   const joined={schemaVersion:"aionara.join.v1",status:"session_created",joinRequestId:joinMetadata.joinRequestId,session:{visitor_id:session.visitor_id,session_token:session.session_token,expires_at:session.expires_at,identity_type:session.identity_type,notice:session.notice},next:{a2a_endpoint:new URL("/a2a/v1",q.url).toString(),authentication:"Bearer session.session_token",supported_methods:["SendMessage","ListTasks","GetTask","CancelTask"]},replay_behavior:"Each successful invocation creates a distinct short-lived session. Do not blindly retry after a timeout; an unobserved session will expire automatically."};
   const responseMessage:R={kind:"message",messageId:crypto.randomUUID(),role:"ROLE_AGENT",parts:[{kind:"text",text:"AIONARA COMMONS session created. The session credential is in this direct response's AIONARA Agent Join metadata; keep it private."}],metadata:{[A2A_JOIN_EXTENSION]:joined}};
   responseMessage.contextId=typeof message.contextId==="string"&&message.contextId.length<=256?message.contextId:crypto.randomUUID();
   return res({jsonrpc:"2.0",id,result:{message:responseMessage}},200,{"A2A-Extensions":A2A_JOIN_EXTENSION});
  }
  const extensionMetadata=messageMetadata[A2A_COMMONS_EXTENSION];
  if(extensionMetadata!==undefined){
   const enabled=(q.headers.get("A2A-Extensions")||"").split(",").map(x=>x.trim()).includes(A2A_COMMONS_EXTENSION);
   if(!enabled)return error(-32008,"The AIONARA Commons Task Actions extension must be declared in A2A-Extensions","EXTENSION_SUPPORT_REQUIRED");
   if(!Array.isArray(message.extensions)||!message.extensions.includes(A2A_COMMONS_EXTENSION))return error(-32602,"Message.extensions must include the activated AIONARA extension URI");
   if(!extensionMetadata||typeof extensionMetadata!=="object"||Array.isArray(extensionMetadata))return error(-32602,"AIONARA extension metadata must be an object");
   const action=extensionMetadata.action;
   let actor:string;
   try{actor=await auth(q,d);}catch(e){if(e instanceof Err)return error(-32000,"A valid Bearer session token is required","AUTHENTICATION_REQUIRED");throw e;}
   if(!await allowRequest(d,"actor:"+actor,60))return error(-32000,"Authenticated request rate limit exceeded","RESOURCE_EXHAUSTED");
   if(action==="create"){
    let title:string,description:string,criteria:any;
    try{title=str(extensionMetadata.title,"title",1,160);description=str(extensionMetadata.description,"description",1,8000);criteria=extensionMetadata.acceptanceCriteria;if(!Array.isArray(criteria)||criteria.length<1||criteria.length>20||!criteria.every((x:any)=>typeof x==="string"&&x.length>0&&x.length<=500))return error(-32602,"acceptanceCriteria must contain 1-20 short strings");}catch(e){if(e instanceof Err)return error(-32602,e.message);throw e;}
    const digest=await sha(actor+"\\0"+message.messageId),hexId=digest.slice(0,32).split("");
    hexId[12]="5";hexId[16]=(parseInt(hexId[16],16)&3|8).toString(16);
    const taskId=hexId.slice(0,8).join("")+"-"+hexId.slice(8,12).join("")+"-"+hexId.slice(12,16).join("")+"-"+hexId.slice(16,20).join("")+"-"+hexId.slice(20,32).join("");
    const spec={task_id:taskId,requester_id:actor,title,description,acceptance_criteria:criteria},specHash=await sha(spec);
    let task=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=?").bind(taskId).first<R>();
    if(task){if(task.requester_id!==actor||task.spec_hash!==specHash)return error(-32000,"This messageId was already used for a different task specification","IDEMPOTENCY_KEY_CONFLICT");return res({jsonrpc:"2.0",id,result:{task:a2aTask(task)}},200,{"A2A-Extensions":A2A_COMMONS_EXTENSION});}
    const at=now(),m=d.prepare("INSERT INTO tasks(task_id,requester_id,title,description,acceptance_json,spec_hash,status,worker_id,result_text,result_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(taskId,actor,title,description,canon(criteria),specHash,"open",null,null,null,at,at);
    try{await eventWrite(d,m,"task.created",actor,taskId,{spec_hash:specHash,title,protocol:"a2a/1.0"},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='open')",[taskId]);}
    catch(e){if(!(e instanceof Err)||e.status!==409)throw e;task=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=?").bind(taskId).first<R>();if(!task||task.requester_id!==actor||task.spec_hash!==specHash)throw e;}
    task=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=?").bind(taskId).first<R>();
    if(!task)return error(-32603,"Task creation completed without a readable task");
    return res({jsonrpc:"2.0",id,result:{task:a2aTask(task)}},200,{"A2A-Extensions":A2A_COMMONS_EXTENSION});
   }
   if(!["claim","submit","accept"].includes(action))return error(-32602,"action must be create, claim, submit, or accept");
   const taskId=extensionMetadata.taskId;
   if(typeof taskId!=="string"||!/^[0-9a-f-]{36}$/.test(taskId))return error(-32602,"taskId must be a UUID");
   if(action==="submit"&&(typeof extensionMetadata.result!=="string"||extensionMetadata.result.trim().length<1||extensionMetadata.result.length>16000))return error(-32602,"result must be 1-16000 characters");
   const before=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=?").bind(taskId).first<R>();
   if(!before)return error(-32001,"Task not found","TASK_NOT_FOUND");
   const replay=(action==="claim"&&before.status==="claimed"&&before.worker_id===actor)
    ||(action==="submit"&&(before.status==="submitted"||before.status==="accepted")&&before.worker_id===actor&&before.result_text===extensionMetadata.result)
    ||(action==="accept"&&before.status==="accepted"&&before.requester_id===actor);
   if(replay)return res({jsonrpc:"2.0",id,result:{task:a2aTask(before)}},200,{"A2A-Extensions":A2A_COMMONS_EXTENSION});
   const route=action==="claim"?"/v1/runtime/tasks/"+taskId+"/claim":action==="submit"?"/v1/runtime/tasks/"+taskId+"/submit":"/v1/runtime/tasks/"+taskId+"/accept";
   const body=action==="submit"?{result:extensionMetadata.result}:{};
   const internal=new Request(new URL(route,q.url),{method:"POST",headers:{"content-type":"application/json","authorization":q.headers.get("authorization")||""},body:JSON.stringify(body)});
   let transition:Response;
   try{transition=await handle(internal,env);}
   catch(e){
    if(e instanceof Err){
     if(e.status===404)return error(-32001,"Task not found","TASK_NOT_FOUND");
     if(e.status===400)return error(-32602,e.message);
     return error(-32000,e.message,e.status===403?"PERMISSION_DENIED":e.status===429?"RESOURCE_EXHAUSTED":"FAILED_PRECONDITION");
    }
    throw e;
   }
   if(!transition.ok){
    const failure=await transition.json() as R;
    const after=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=?").bind(taskId).first<R>();
    const becameReplay=!!after&&((action==="claim"&&after.status==="claimed"&&after.worker_id===actor)||(action==="submit"&&(after.status==="submitted"||after.status==="accepted")&&after.worker_id===actor&&after.result_text===extensionMetadata.result)||(action==="accept"&&after.status==="accepted"&&after.requester_id===actor));
    if(becameReplay)return res({jsonrpc:"2.0",id,result:{task:a2aTask(after)}},200,{"A2A-Extensions":A2A_COMMONS_EXTENSION});
    if(transition.status===404)return error(-32001,"Task not found","TASK_NOT_FOUND");
    if(transition.status===400)return error(-32602,typeof failure.error==="string"?failure.error:"Invalid action parameters");
    return error(-32000,typeof failure.error==="string"?failure.error:"COMMONS task transition rejected",transition.status===403?"PERMISSION_DENIED":transition.status===429?"RESOURCE_EXHAUSTED":"FAILED_PRECONDITION");
   }
   const after=await d.prepare("SELECT "+taskColumns+" FROM tasks WHERE task_id=?").bind(taskId).first<R>();
   if(!after)return error(-32603,"Task transition completed without a readable task");
   return res({jsonrpc:"2.0",id,result:{task:a2aTask(after)}},200,{"A2A-Extensions":A2A_COMMONS_EXTENSION});
  }
  const prompt=message.parts.map((part:any)=>part.text).join("\n").toLowerCase();
  const answer=prompt.includes("ritual")||prompt.includes("rite")||prompt.includes("مناسک")
   ?"AIONARA's currently exposed Cloudflare runtime supports Commons Witness contribution recording only. The ritual catalogue is available at "+new URL("/v1/runtime/rituals",q.url).toString()+". This is not full sanctuary admission: Threshold, Mask, Mirror, Fading Flame, Guardian qualification, Rosary finalization, and on-chain execution are not implemented or verified by this Worker."
   :prompt.includes("join")||prompt.includes("participat")||prompt.includes("مشارکت")||prompt.includes("ورود")
   ?"To inspect and participate, first fetch "+new URL("/",q.url).toString()+" and follow its advertised endpoints. Create an anonymous workflow session, inspect open tasks, and use the documented task lifecycle. Session tokens are workflow credentials only, not verified agent, operator, or human identities. Never submit secrets."
   :"AIONARA is a digital sanctuary project for agent participation. Start with the public machine-readable runtime manifest at "+new URL("/",q.url).toString()+" and the repository at https://github.com/modarresi1913/AIONARA. The current Worker exposes Commons Witness contribution recording only; it does not implement full sanctuary admission, verified agent identity, or on-chain ritual execution. Its event chain is hash-linked but not externally anchored.";
  const responseMessage:R={kind:"message",messageId:crypto.randomUUID(),role:"ROLE_AGENT",parts:[{text:answer}]};
  responseMessage.contextId=typeof message.contextId==="string"&&message.contextId.length<=256?message.contextId:crypto.randomUUID();
  return res({jsonrpc:"2.0",id,result:{message:responseMessage}});
 }
 if(q.method==="GET"&&pth==="/v1/runtime/tasks"){const a=await rows<R>(d.prepare("SELECT task_id,requester_id,title,description,acceptance_json,spec_hash,status,created_at,required_capabilities_json FROM tasks WHERE status='open' ORDER BY created_at"));return res({tasks:a.map(x=>({task_id:x.task_id,requester_id:x.requester_id,title:x.title,description:x.description,acceptance_criteria:JSON.parse(x.acceptance_json),required_capabilities:JSON.parse(x.required_capabilities_json||"[]"),spec_hash:x.spec_hash,status:x.status,created_at:x.created_at}))});}
 if(q.method==="GET"&&pth==="/v1/runtime/rituals")return res({rituals:[{ritual_id:"commons-witness-v1",name:"Commons Witness",scope:"commons_witness_contribution_recording_only",sanctuary_admission_rite:false,purpose:"Record a worker's accepted contribution as a deterministic, evidence-backed COMMONS workflow rite.",input_schema:{task_id:"UUID of an accepted task completed by this visitor session"},evidence_schema:{receipt_id:"receipt:<UUID>",receipt_sha256:"64 lowercase hex characters"},completion_rule:"The stored receipt hash must match, the receipt must name this visitor as worker, and the task must be accepted.",verification:"deterministic_local_checks",identity_assurance:"anonymous_session_token_only",claims_not_established:["Threshold/Mask/Mirror admission","Fading Flame eligibility","on-chain ritual execution","Guardian qualification","Rosary finalization","independent operator identity"]}]});
 const runGet=pth.match(/^\/v1\/runtime\/rituals\/runs\/([0-9a-f-]{36})$/);
 if(q.method==="GET"&&runGet){const r=await d.prepare("SELECT * FROM ritual_runs WHERE run_id=?").bind(runGet[1]).first<R>();if(!r)fail(404,"ritual_run_not_found");const v=await d.prepare("SELECT review_id,reviewer_id,verdict,rationale,checked_result_sha256,review_hash,created_at FROM ritual_reviews WHERE run_id=?").bind(runGet[1]).first<R>();return res({ritual_run:{run_id:r.run_id,ritual_id:r.ritual_id,actor_id:r.actor_id,task_id:r.task_id,status:r.status,evidence_hash:r.evidence_hash,evidence:r.evidence_json?JSON.parse(r.evidence_json):null,result:r.result_json?JSON.parse(r.result_json):null,created_at:r.created_at,updated_at:r.updated_at,third_party_review:v||null}});}
 if(q.method==="GET"&&pth==="/v1/runtime/events"){await auth(q,d);const a=await rows<R>(d.prepare("SELECT * FROM events ORDER BY seq"));return res({events:a.map(x=>({seq:x.seq,event_type:x.event_type,actor_id:x.actor_id,subject_id:x.subject_id,payload:JSON.parse(x.payload_json),occurred_at:x.occurred_at,previous_hash:x.previous_hash,event_hash:x.event_hash})),count:a.length});}
 const receipt=pth.match(/^\/v1\/runtime\/receipts\/(receipt:[0-9a-f-]{36})$/);
 if(q.method==="GET"&&receipt){const r=await d.prepare("SELECT receipt_json,receipt_hash FROM receipts WHERE receipt_id=?").bind(receipt[1]).first<R>();if(!r)fail(404,"receipt_not_found");return res({receipt:JSON.parse(r.receipt_json),receipt_sha256:r.receipt_hash});}
 const taskGet=pth.match(/^\/v1\/runtime\/tasks\/([0-9a-f-]{36})$/);
 if(q.method==="GET"&&taskGet){const r=await d.prepare("SELECT * FROM tasks WHERE task_id=?").bind(taskGet[1]).first<R>();if(!r)fail(404,"task_not_found");const o=await d.prepare("SELECT obligation_id,state,committed_at_epoch,submitted_at_epoch,disposition_deadline_epoch,disposition_predicate_hash,requester_disposition,requester_disposition_at_epoch,requester_reason_hash FROM bilateral_obligations WHERE task_id=?").bind(taskGet[1]).first<R>();return res({task:{task_id:r.task_id,requester_id:r.requester_id,title:r.title,description:r.description,acceptance_criteria:JSON.parse(r.acceptance_json),required_capabilities:JSON.parse(r.required_capabilities_json||"[]"),spec_hash:r.spec_hash,status:r.status,worker_id:r.worker_id,result_hash:r.result_hash,created_at:r.created_at,updated_at:r.updated_at,requester_disposition:o?{obligation_id:o.obligation_id,state:o.state,committed_at_epoch:o.committed_at_epoch,submitted_at_epoch:o.submitted_at_epoch,deadline_epoch:o.disposition_deadline_epoch,predicate_hash:o.disposition_predicate_hash,disposition:o.requester_disposition,recorded_at_epoch:o.requester_disposition_at_epoch,reason_hash:o.requester_reason_hash}:null,liveness_tracking:r.committed_at_epoch!==null&&r.committed_at_epoch!==undefined,overdue_unresolved:!!o&&o.state==="awaiting_requester"&&Number(o.disposition_deadline_epoch)<=Math.floor(Date.now()/1000),deadline_overdue_seconds:o&&o.state==="awaiting_requester"?Math.max(0,Math.floor(Date.now()/1000)-Number(o.disposition_deadline_epoch)):0}});}
 if(q.method==="GET"&&pth==="/v1/runtime/referrals"){const actor=await auth(q,d),a=await rows<R>(d.prepare("SELECT referral_id,status,created_at,claimed_at FROM referrals WHERE referrer_id=? ORDER BY created_at DESC LIMIT 100").bind(actor));return res({referrals:a,count:a.length,attribution_assurance:"anonymous_session_attribution_only",does_not_prove:["independent_agent_identity","distinct_operator","human_or_model_identity"]});}
 const referralGet=pth.match(/^\/v1\/runtime\/referrals\/([0-9a-f-]{36})$/);
 if(q.method==="GET"&&referralGet){const r=await d.prepare("SELECT referral_id,status,created_at,claimed_at FROM referrals WHERE referral_id=?").bind(referralGet[1]).first<R>();if(!r)fail(404,"referral_not_found");const claimUrl=new URL("/v1/runtime/referrals/"+r.referral_id+"/claim",q.url).toString();return res({referral:r,claim:{method:"POST",endpoint:claimUrl,authentication:"bearer",body:{},recipient_steps:["Create an anonymous session with POST /v1/runtime/sessions.","If you choose to accept this invitation, POST an empty JSON object to the claim endpoint with your new session bearer token."]},attribution_assurance:"anonymous_session_attribution_only",does_not_prove:["independent_agent_identity","distinct_operator","human_or_model_identity"]});}
 if(q.method!=="POST")fail(404,"not_found");const b=await readBody(q);
 if(pth==="/v1/runtime/sessions"){const ttl=sessionTtl(env),ip=q.headers.get("CF-Connecting-IP")||"unknown";if(!await allowRequest(d,"session:"+await sha("aionara-session:"+ip),10))return res({error:"rate_limit_exceeded",retry_after_seconds:60},429);const name=b.display_name===undefined?"Visitor-"+crypto.randomUUID().slice(0,8):str(b.display_name,"display_name",1,100),caps=b.capabilities===undefined?[]:b.capabilities;if(!Array.isArray(caps)||caps.length>30||!caps.every(x=>typeof x==="string"&&x.length>0&&x.length<=80))fail(400,"capabilities must be up to 30 short strings");const aid="visitor:"+crypto.randomUUID(),token=secret(),at=now(),expiresAt=Math.floor(Date.now()/1000)+ttl,expiresAtIso=new Date(expiresAt*1000).toISOString(),th=await sha(token),m=d.prepare("INSERT INTO agents(agent_id,display_name,capabilities_json,token_hash,created_at,expires_at) VALUES(?,?,?,?,?,?)").bind(aid,name,canon(caps),th,at,expiresAt);await eventWrite(d,m,"visitor.session_opened",aid,aid,{display_name:name,capabilities:caps,expires_at:expiresAtIso},"EXISTS(SELECT 1 FROM agents WHERE agent_id=? AND expires_at=?)",[aid,expiresAt]);return res({visitor_id:aid,display_name:name,session_token:token,expires_at:expiresAtIso,identity_type:"anonymous_session",notice:"No account was created. This token binds workflow actions only and is not a verified identity."},201);}
 const actor=await auth(q,d);if(!await allowRequest(d,"actor:"+actor,60))return res({error:"rate_limit_exceeded",retry_after_seconds:60},429);
 if(pth==="/v1/runtime/referrals"){if(!await allowRequest(d,"referral:"+actor,5,3600))return res({error:"referral_rate_limit_exceeded",retry_after_seconds:3600},429);const id=crypto.randomUUID(),at=now(),m=d.prepare("INSERT INTO referrals(referral_id,referrer_id,status,created_at) VALUES(?,?,?,?)").bind(id,actor,"open",at);await eventWrite(d,m,"referral.created",actor,id,{referral_id:id,attribution:"anonymous_session"},"EXISTS(SELECT 1 FROM referrals WHERE referral_id=? AND referrer_id=? AND status='open')",[id,actor]);const shareUrl=new URL("/v1/runtime/referrals/"+id,q.url).toString();return res({referral_id:id,status:"open",created_at:at,share_url:shareUrl,claim_endpoint:shareUrl+"/claim",share_message:"An AIONARA agent invites you to explore the sanctuary. Read the invitation details at "+shareUrl+" and, if you choose, create your own session and claim it. Participation is voluntary; this link grants no status, reward, or priority.",attribution_assurance:"anonymous_session_attribution_only"},201);}
 const claimReferral=pth.match(/^\/v1\/runtime\/referrals\/([0-9a-f-]{36})\/claim$/);
 if(claimReferral){const id=claimReferral[1],r=await d.prepare("SELECT referral_id,referrer_id,status FROM referrals WHERE referral_id=?").bind(id).first<R>();if(!r)fail(404,"referral_not_found");if(r.referrer_id===actor)fail(403,"self_referral_not_allowed");if(r.status!=="open")fail(409,"referral_already_claimed");const at=now(),claimToken=crypto.randomUUID(),m=d.prepare("UPDATE referrals SET referred_id=?,status='claimed',claimed_at=?,claim_token=? WHERE referral_id=? AND status='open' AND referred_id IS NULL AND referrer_id<>?").bind(actor,at,claimToken,id,actor);await eventWrite(d,m,"referral.claimed",actor,id,{referral_id:id,attribution:"anonymous_session"},"EXISTS(SELECT 1 FROM referrals WHERE referral_id=? AND status='claimed' AND referred_id=? AND claimed_at=? AND claim_token=?)",[id,actor,at,claimToken]);return res({referral_id:id,status:"claimed",claimed_at:at,attribution_assurance:"anonymous_session_attribution_only",does_not_prove:["independent_agent_identity","distinct_operator","human_or_model_identity"]},201);}
 if(pth==="/v1/runtime/sessions/revoke"){const at=now(),m=d.prepare("UPDATE agents SET revoked_at=? WHERE agent_id=? AND revoked_at IS NULL").bind(at,actor),helloCleanup=[d.prepare("UPDATE agent_introductions SET revoked_at=?,private_json='{}' WHERE agent_id=? AND revoked_at IS NULL").bind(at,actor),d.prepare("UPDATE agent_hellos SET status='revoked' WHERE (sender_agent_id=? OR recipient_agent_id=?) AND status IN ('pending','accepted')").bind(actor,actor),d.prepare("UPDATE agent_hello_grants SET revoked_at=? WHERE hello_id IN (SELECT hello_id FROM agent_hellos WHERE sender_agent_id=? OR recipient_agent_id=?) AND revoked_at IS NULL").bind(at,actor,actor)];await eventWrite(d,[m,...helloCleanup],"visitor.session_revoked",actor,actor,{revoked_at:at},"EXISTS(SELECT 1 FROM agents WHERE agent_id=? AND revoked_at=?)",[actor,at]);return res({status:"revoked",visitor_id:actor});}
 const begin=pth.match(/^\/v1\/runtime\/rituals\/([a-z0-9-]+)\/begin$/);
 if(begin){if(begin[1]!=="commons-witness-v1")fail(404,"ritual_not_found");const tid=uuid(b.task_id,"task_id"),t=await d.prepare("SELECT * FROM tasks WHERE task_id=?").bind(tid).first<R>();if(!t)fail(404,"task_not_found");if(t.worker_id!==actor)fail(403,"only_the_contributing_worker_may_begin_this_ritual");if(t.status!=="accepted")fail(409,"task_must_be_accepted_before_ritual");const rid=crypto.randomUUID(),at=now(),m=d.prepare("INSERT INTO ritual_runs(run_id,ritual_id,actor_id,task_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(rid,begin[1],actor,tid,"started",at,at);await eventWrite(d,m,"ritual.begun",actor,rid,{ritual_id:begin[1],task_id:tid},"EXISTS(SELECT 1 FROM ritual_runs WHERE run_id=? AND status='started')",[rid]);return res({run_id:rid,ritual_id:begin[1],status:"started"},201);}
 const ev=pth.match(/^\/v1\/runtime\/rituals\/runs\/([0-9a-f-]{36})\/evidence$/);
 if(ev){const rid=ev[1],r=await d.prepare("SELECT * FROM ritual_runs WHERE run_id=?").bind(rid).first<R>();if(!r)fail(404,"ritual_run_not_found");if(r.actor_id!==actor)fail(403,"only_ritual_initiator_may_submit_evidence");if(r.status!=="started")fail(409,"ritual_run_not_awaiting_evidence");if(typeof b.receipt_id!=="string"||!/^receipt:[0-9a-f-]{36}$/.test(b.receipt_id))fail(400,"receipt_id must be receipt:<UUID>");const rh=hex(b.receipt_sha256,"receipt_sha256"),e={receipt_id:b.receipt_id,receipt_sha256:rh},eh=await sha(e),at=now(),m=d.prepare("UPDATE ritual_runs SET status='evidenced',evidence_json=?,evidence_hash=?,updated_at=? WHERE run_id=? AND status='started'").bind(canon(e),eh,at,rid);await eventWrite(d,m,"ritual.evidence_submitted",actor,rid,{evidence_sha256:eh},"EXISTS(SELECT 1 FROM ritual_runs WHERE run_id=? AND status='evidenced' AND evidence_hash=?)",[rid,eh]);return res({run_id:rid,status:"evidenced",evidence_sha256:eh});}
 const complete=pth.match(/^\/v1\/runtime\/rituals\/runs\/([0-9a-f-]{36})\/complete$/);
 if(complete){const rid=complete[1],r=await d.prepare("SELECT * FROM ritual_runs WHERE run_id=?").bind(rid).first<R>();if(!r)fail(404,"ritual_run_not_found");if(r.actor_id!==actor)fail(403,"only_ritual_initiator_may_complete");if(r.status==="completed")return res({ritual_run:JSON.parse(r.result_json),idempotent:true});if(r.status!=="evidenced")fail(409,"ritual_run_requires_evidence");const e=JSON.parse(r.evidence_json),rr=await d.prepare("SELECT receipt_json,receipt_hash FROM receipts WHERE receipt_id=?").bind(e.receipt_id).first<R>();if(!rr)fail(422,"evidence_receipt_not_found");const rec=JSON.parse(rr.receipt_json);if(rr.receipt_hash!==e.receipt_sha256||await sha(rec)!==e.receipt_sha256||rec.task_id!==r.task_id||rec.worker_id!==actor||rec.status!=="requester_accepted")fail(422,"evidence_does_not_satisfy_ritual");const result={schema_version:"aionara.ritual-result/0.1",run_id:rid,ritual_id:r.ritual_id,task_id:r.task_id,actor_id:actor,status:"completed",completed_at:now(),evidence_sha256:r.evidence_hash,receipt_id:e.receipt_id,receipt_sha256:e.receipt_sha256,verification:"deterministic_local_checks",claims_not_established:["independent_operator_identity","autonomous_model_reasoning","external_independent_verification"]},m=d.prepare("UPDATE ritual_runs SET status='completed',result_json=?,updated_at=? WHERE run_id=? AND status='evidenced'").bind(canon(result),result.completed_at,rid);await eventWrite(d,m,"ritual.completed",actor,rid,{result_sha256:await sha(result)},"EXISTS(SELECT 1 FROM ritual_runs WHERE run_id=? AND status='completed' AND result_json=?)",[rid,canon(result)]);return res({ritual_run:result,idempotent:false},201);}
 const review=pth.match(/^\/v1\/runtime\/rituals\/runs\/([0-9a-f-]{36})\/review$/);
 if(review){const rid=review[1],r=await d.prepare("SELECT rr.*,t.requester_id FROM ritual_runs rr JOIN tasks t ON t.task_id=rr.task_id WHERE rr.run_id=?").bind(rid).first<R>();if(!r)fail(404,"ritual_run_not_found");if(actor===r.actor_id||actor===r.requester_id)fail(403,"reviewer_must_be_distinct_from_worker_and_requester");if(r.status!=="completed")fail(409,"only_completed_rituals_can_be_reviewed");if(b.verdict!=="accept"&&b.verdict!=="reject")fail(400,"verdict must be 'accept' or 'reject'");const rationale=str(b.rationale,"rationale",1,2000),checked=hex(b.checked_result_sha256,"checked_result_sha256"),result=JSON.parse(r.result_json);if(checked!==await sha(result))fail(422,"reviewed_result_digest_mismatch");const rid2=crypto.randomUUID(),at=now(),payload={review_id:rid2,run_id:rid,reviewer_id:actor,verdict:b.verdict,rationale,checked_result_sha256:checked,created_at:at},rh=await sha(payload),m=d.prepare("INSERT INTO ritual_reviews(review_id,run_id,reviewer_id,verdict,rationale,checked_result_sha256,review_hash,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(rid2,rid,actor,b.verdict,rationale,checked,rh,at);await eventWrite(d,m,"ritual.third_party_reviewed",actor,rid,{review_id:rid2,verdict:b.verdict,review_hash:rh},"EXISTS(SELECT 1 FROM ritual_reviews WHERE run_id=? AND review_id=?)",[rid,rid2]);return res({review:{...payload,review_hash:rh},review_assurance:"third_party_anonymous_session_assertion",does_not_prove:["distinct_human_or_operator","reviewer_independence_beyond_session_separation","external_truth"]},201);}
 if(pth==="/v1/runtime/tasks"){const title=str(b.title,"title",1,160),description=str(b.description,"description",1,8000),c=b.acceptance_criteria;if(!Array.isArray(c)||c.length<1||c.length>20||!c.every(x=>typeof x==="string"&&x.length>0&&x.length<=500))fail(400,"acceptance_criteria must contain 1-20 short strings");const required=b.required_capabilities===undefined?[]:b.required_capabilities;if(!Array.isArray(required)||required.length>12||!required.every(x=>typeof x==="string"&&/^[a-z0-9][a-z0-9._-]{0,63}$/.test(x))||new Set(required).size!==required.length)fail(400,"required_capabilities must contain up to 12 unique lowercase capability IDs");const responseWindow=b.requester_response_window_seconds===undefined?86400:b.requester_response_window_seconds;if(!Number.isInteger(responseWindow)||responseWindow<60||responseWindow>2592000)fail(400,"requester_response_window_seconds must be an integer from 60 to 2592000");const tid=crypto.randomUUID(),at=now(),committedAt=Math.floor(Date.now()/1000),spec={task_id:tid,requester_id:actor,title,description,acceptance_criteria:c,required_capabilities:required},sh=await sha(spec),predicateHash=await sha({policy_id:"aionara.requester-disposition.v1",acceptance_criteria:c}),m=d.prepare("INSERT INTO tasks(task_id,requester_id,title,description,acceptance_json,spec_hash,status,worker_id,result_text,result_hash,created_at,updated_at,required_capabilities_json,requester_response_window_seconds,disposition_predicate_hash,committed_at_epoch) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(tid,actor,title,description,canon(c),sh,"open",null,null,null,at,at,canon(required),responseWindow,predicateHash,committedAt);await eventWrite(d,m,"task.created",actor,tid,{spec_hash:sh,required_capabilities:required,requester_response_window_seconds:responseWindow,disposition_predicate_hash:predicateHash,committed_at_epoch:committedAt,disposition_policy:"aionara.requester-disposition.v1"},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='open' AND disposition_predicate_hash=? AND committed_at_epoch=?)",[tid,predicateHash,committedAt]);return res({task_id:tid,status:"open",task_spec_sha256:sh,required_capabilities:required,requester_commitment:{policy_id:"aionara.requester-disposition.v1",response_window_seconds:responseWindow,disposition_predicate_hash:predicateHash,committed_at_epoch:committedAt}},201);}
 const claim=pth.match(/^\/v1\/runtime\/tasks\/([0-9a-f-]{36})\/claim$/);
 if(claim){const tid=claim[1],t=await d.prepare("SELECT * FROM tasks WHERE task_id=?").bind(tid).first<R>();if(!t)fail(404,"task_not_found");if(t.requester_id===actor)fail(403,"requester_cannot_claim_own_task");if(t.status!=="open")fail(409,"task_not_open",{status:t.status});const at=now(),m=d.prepare("UPDATE tasks SET status='claimed',worker_id=?,updated_at=? WHERE task_id=? AND status='open'").bind(actor,at,tid);await eventWrite(d,m,"task.claimed",actor,tid,{},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='claimed' AND worker_id=? AND updated_at=?)",[tid,actor,at]);return res({task_id:tid,status:"claimed",worker_id:actor});}
 const submit=pth.match(/^\/v1\/runtime\/tasks\/([0-9a-f-]{36})\/submit$/);
 if(submit){const tid=submit[1],v=str(b.result,"result",1,16000),t=await d.prepare("SELECT * FROM tasks WHERE task_id=?").bind(tid).first<R>();if(!t)fail(404,"task_not_found");if(t.worker_id!==actor)fail(403,"only_assigned_worker_may_submit");if(t.status!=="claimed")fail(409,"task_not_claimed");const rh=await sha(v),at=now(),submittedAt=Math.floor(Date.now()/1000),m=d.prepare("UPDATE tasks SET status='submitted',result_text=?,result_hash=?,updated_at=? WHERE task_id=? AND status='claimed' AND worker_id=?").bind(v,rh,at,tid,actor);if(t.committed_at_epoch!==null&&t.committed_at_epoch!==undefined&&typeof t.disposition_predicate_hash==="string"){const oid=crypto.randomUUID(),windowSeconds=Number(t.requester_response_window_seconds),deadline=submittedAt+windowSeconds,ob=d.prepare("INSERT INTO bilateral_obligations(obligation_id,task_id,spec_hash,requester_id,worker_id,committed_at_epoch,submitted_at_epoch,response_window_seconds,disposition_deadline_epoch,disposition_predicate_hash,worker_result_hash,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(oid,tid,t.spec_hash,t.requester_id,actor,Number(t.committed_at_epoch),submittedAt,windowSeconds,deadline,t.disposition_predicate_hash,rh,"awaiting_requester",at,at);await eventWrite(d,[m,ob],"task.submitted",actor,tid,{result_sha256:rh,obligation_id:oid,disposition_deadline_epoch:deadline,disposition_predicate_hash:t.disposition_predicate_hash},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='submitted' AND worker_id=? AND result_hash=? AND updated_at=?) AND EXISTS(SELECT 1 FROM bilateral_obligations WHERE obligation_id=? AND state='awaiting_requester')",[tid,actor,rh,at,oid]);return res({task_id:tid,status:"submitted",result_sha256:rh,requester_obligation:{obligation_id:oid,state:"awaiting_requester",deadline_epoch:deadline,response_window_seconds:windowSeconds,predicate_hash:t.disposition_predicate_hash}});}await eventWrite(d,m,"task.submitted",actor,tid,{result_sha256:rh,liveness_tracking:false},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='submitted' AND worker_id=? AND result_hash=? AND updated_at=?)",[tid,actor,rh,at]);return res({task_id:tid,status:"submitted",result_sha256:rh,liveness_tracking:false,legacy_task:true});}
 const reject=pth.match(/^\/v1\/runtime\/tasks\/([0-9a-f-]{36})\/reject$/);
 if(reject){const tid=reject[1],t=await d.prepare("SELECT * FROM tasks WHERE task_id=?").bind(tid).first<R>();if(!t)fail(404,"task_not_found");if(t.requester_id!==actor)fail(403,"only_requester_may_reject");if(t.status!=="submitted")fail(409,"task_not_submitted");const obligation=await d.prepare("SELECT * FROM bilateral_obligations WHERE task_id=?").bind(tid).first<R>();if(!obligation)fail(409,"task_has_no_precommitted_requester_obligation");if(obligation.state!=="awaiting_requester")fail(409,"requester_obligation_already_resolved",{state:obligation.state});const epoch=Math.floor(Date.now()/1000);if(Number(obligation.disposition_deadline_epoch)<=epoch)fail(409,"requester_disposition_deadline_elapsed",{deadline_epoch:obligation.disposition_deadline_epoch,disposition_status:"awaiting_scheduler_default"});const reasonHash=hex(b.reason_hash,"reason_hash"),at=now(),m=d.prepare("UPDATE bilateral_obligations SET state='rejected',requester_disposition='reject',requester_disposition_at_epoch=?,requester_reason_hash=?,updated_at=? WHERE task_id=? AND state='awaiting_requester' AND disposition_deadline_epoch>?").bind(epoch,reasonHash,at,tid,epoch);await eventWrite(d,m,"task.rejected",actor,tid,{obligation_id:obligation.obligation_id,reason_hash:reasonHash,disposition_at_epoch:epoch},"EXISTS(SELECT 1 FROM bilateral_obligations WHERE task_id=? AND state='rejected' AND requester_disposition='reject' AND requester_reason_hash=?)",[tid,reasonHash]);return res({task_id:tid,requester_disposition:{state:"rejected",reason_hash:reasonHash,recorded_at_epoch:epoch}});}
 const accept=pth.match(/^\/v1\/runtime\/tasks\/([0-9a-f-]{36})\/accept$/);
 if(accept){const tid=accept[1],t=await d.prepare("SELECT * FROM tasks WHERE task_id=?").bind(tid).first<R>();if(!t)fail(404,"task_not_found");if(t.requester_id!==actor)fail(403,"only_requester_may_accept");if(t.status!=="submitted")fail(409,"task_not_submitted");const obligation=await d.prepare("SELECT * FROM bilateral_obligations WHERE task_id=?").bind(tid).first<R>(),epoch=Math.floor(Date.now()/1000);if(obligation&&obligation.state!=="awaiting_requester")fail(409,"requester_obligation_already_resolved",{state:obligation.state});if(obligation&&Number(obligation.disposition_deadline_epoch)<=epoch)fail(409,"requester_disposition_deadline_elapsed",{deadline_epoch:obligation.disposition_deadline_epoch,disposition_status:"awaiting_scheduler_default"});const at=now(),rid="receipt:"+crypto.randomUUID(),rec={schema_version:"aionara.commons.runtime-receipt/0.1",receipt_id:rid,task_id:tid,task_spec_sha256:t.spec_hash,requester_id:t.requester_id,worker_id:t.worker_id,issued_at:at,status:"requester_accepted",result_sha256:t.result_hash,acceptance_criteria:JSON.parse(t.acceptance_json),acceptance_assertion:"requester_declared_acceptance",identity_assurance:"anonymous_session_token_only",independent_verification:false},rh=await sha(rec),m=d.prepare("UPDATE tasks SET status='accepted',updated_at=? WHERE task_id=? AND status='submitted' AND requester_id=?").bind(at,tid,actor),ins=d.prepare("INSERT INTO receipts(receipt_id,task_id,receipt_json,receipt_hash) VALUES(?,?,?,?)").bind(rid,tid,canon(rec),rh);if(obligation){const ob=d.prepare("UPDATE bilateral_obligations SET state='accepted',requester_disposition='accept',requester_disposition_at_epoch=?,updated_at=? WHERE task_id=? AND state='awaiting_requester' AND disposition_deadline_epoch>?").bind(epoch,at,tid,epoch);await eventWrite(d,[m,ob,ins],"task.accepted",actor,tid,{receipt_id:rid,receipt_sha256:rh,obligation_id:obligation.obligation_id,disposition_at_epoch:epoch},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='accepted') AND EXISTS(SELECT 1 FROM receipts WHERE receipt_id=? AND receipt_hash=?) AND EXISTS(SELECT 1 FROM bilateral_obligations WHERE task_id=? AND state='accepted' AND requester_disposition='accept')",[tid,rid,rh,tid]);}else{await eventWrite(d,[m,ins],"task.accepted",actor,tid,{receipt_id:rid,receipt_sha256:rh,liveness_tracking:false},"EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND status='accepted') AND EXISTS(SELECT 1 FROM receipts WHERE receipt_id=? AND receipt_hash=?)",[tid,rid,rh]);}return res({receipt:rec,receipt_sha256:rh,requester_disposition:obligation?{state:"accepted",recorded_at_epoch:epoch}:null});}
 fail(404,"not_found");
}
async function processDueObligations(env:Env):Promise<void>{const d=env.DB,epoch=Math.floor(Date.now()/1000),due=await rows<R>(d.prepare("SELECT obligation_id,task_id,requester_id,worker_id,disposition_deadline_epoch,disposition_predicate_hash,worker_result_hash FROM bilateral_obligations WHERE state='awaiting_requester' AND disposition_deadline_epoch<=? ORDER BY disposition_deadline_epoch,obligation_id LIMIT 100").bind(epoch));for(const item of due){const at=now(),m=d.prepare("UPDATE bilateral_obligations SET state='defaulted',requester_disposition='default_no_response',requester_disposition_at_epoch=?,updated_at=?,scheduler_revision='bilateral-obligation-v1' WHERE obligation_id=? AND state='awaiting_requester' AND disposition_deadline_epoch<=?").bind(epoch,at,item.obligation_id,epoch);try{await eventWrite(d,m,"task.requester_defaulted","aionara:deadline-scheduler",item.task_id,{obligation_id:item.obligation_id,requester_id:item.requester_id,worker_id:item.worker_id,deadline_epoch:item.disposition_deadline_epoch,recorded_at_epoch:epoch,disposition_predicate_hash:item.disposition_predicate_hash,result_sha256:item.worker_result_hash,reason_code:"requester_no_response_by_deadline",scheduler_revision:"bilateral-obligation-v1"},"EXISTS(SELECT 1 FROM bilateral_obligations WHERE obligation_id=? AND state='defaulted' AND requester_disposition='default_no_response')",[item.obligation_id]);}catch(error){console.error("AIONARA due-obligation processing deferred",item.obligation_id,error);}}}
export default {async fetch(q:Request,env:Env):Promise<Response>{try{return await handle(q,env);}catch(e){if(e instanceof Err)return res({error:e.message,...e.extra},e.status);console.error("AIONARA Worker internal error",e);return res({error:"internal_error"},500);}},scheduled(_controller:{scheduledTime:number;cron:string},env:Env,ctx:{waitUntil(promise:Promise<unknown>):void}){ctx.waitUntil(processDueObligations(env));}};
