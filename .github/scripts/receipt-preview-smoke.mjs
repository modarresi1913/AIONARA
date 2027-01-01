import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const base = "https://feat-github-merge-receipts-aionara.modarresi1913.workers.dev";
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]" :
  value && typeof value === "object" ? "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}" :
  JSON.stringify(value);
const hash = (value) => createHash("sha256").update(canonical(value)).digest("hex");
async function request(path, init) {
  const response = await fetch(base + path, init);
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error("Non-JSON response: HTTP " + response.status + " " + response.headers.get("content-type") + " " + raw.slice(0,500)); }
  assert.ok(response.ok, JSON.stringify({status:response.status,data}));
  return {response,data};
}
async function post(path, body) {
  return request(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
}
async function get(url) {
  const response = await fetch(url);
  const body = await response.text();
  assert.equal(response.status,200,body.slice(0,1000));
  return {response,body};
}

const merge = await post("/v1/receipts/from-merge",{repo:"modarresi1913/AIONARA",pr_number:79});
assert.equal(merge.data.receipt.external_disposition.status,"merged");
assert.equal(merge.data.receipt.external_disposition.merge_commit_sha,"e00adf50032c150156885778393265b79ecc6e4d");
assert.equal(merge.data.receipt_sha256,hash(merge.data.receipt));
const mergeJson = await get(merge.data.receipt_url+"?format=json");
const mergePayload = JSON.parse(mergeJson.body);
assert.equal(mergePayload.integrity,"valid");
assert.equal(mergePayload.receipt_sha256,merge.data.receipt_sha256);
const mergePage = await get(merge.data.receipt_url);
assert.match(mergePage.body,/AIONARA external merge receipt/);
const mergeBadge = await get(merge.data.receipt_url+"/badge.svg");
assert.match(mergeBadge.response.headers.get("content-type"),/image\/svg\+xml/);
assert.match(mergeBadge.body,/merge recorded/);
const duplicate = await post("/v1/receipts/from-merge",{repo:"modarresi1913/AIONARA",pr_number:79});
assert.equal(duplicate.data.receipt.receipt_id,merge.data.receipt.receipt_id);
assert.equal(duplicate.data.idempotent,true);

const cancelled = await post("/v1/receipts/from-workflow-run",{repo:"modarresi1913/AIONARA",run_id:53158465225});
assert.equal(cancelled.data.receipt.external_disposition.conclusion,"cancelled");
assert.equal(cancelled.data.receipt_sha256,hash(cancelled.data.receipt));
const cancelledJson = await get(cancelled.data.receipt_url+"?format=json");
assert.equal(JSON.parse(cancelledJson.body).integrity,"valid");
const cancelledPage = await get(cancelled.data.receipt_url);
assert.match(cancelledPage.body,/does not establish anything about the code/);
const cancelledBadge = await get(cancelled.data.receipt_url+"/badge.svg");
assert.match(cancelledBadge.body,/cancelled/);
assert.match(cancelledBadge.body,/#667085/);

console.log(JSON.stringify({
  preview:base,
  merge_receipt:{url:merge.data.receipt_url,sha256:merge.data.receipt_sha256,integrity:"valid",badge:"merge recorded",idempotent:duplicate.data.idempotent},
  cancelled_workflow_receipt:{url:cancelled.data.receipt_url,sha256:cancelled.data.receipt_sha256,integrity:"valid",badge:"cancelled"},
  checks:["GitHub merge source verified","SHA-256 independently recomputed","JSON verification valid","HTML verify page rendered","SVG badge rendered","duplicate merge idempotency","cancelled run recorded as cancelled"]
},null,2));
