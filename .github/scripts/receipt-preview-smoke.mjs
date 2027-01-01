import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const base = "https://1d58e32-aionara.modarresi1913.workers.dev";
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]" :
  value && typeof value === "object" ? "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}" :
  JSON.stringify(value);
const hash = (value) => createHash("sha256").update(canonical(value)).digest("hex");
async function post(path, body) {
  const r = await fetch(base + path, { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body) });
  const raw = await r.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error("Preview returned non-JSON: HTTP " + r.status + " " + r.headers.get("content-type") + " " + raw.slice(0,500)); }
  assert.ok(r.ok, JSON.stringify({status:r.status,data}));
  return data;
}
async function get(url) {
  const r = await fetch(url);
  const body = await r.text();
  assert.equal(r.status, 200, body);
  return { headers:r.headers, body };
}

const merge = await post("/v1/receipts/from-merge", {repo:"modarresi1913/AIONARA",pr_number:79});
assert.equal(merge.receipt.external_disposition.status, "merged");
assert.equal(merge.receipt.external_disposition.merge_commit_sha, "e00adf50032c150156885778393265b79ecc6e4d");
assert.equal(merge.receipt_sha256, hash(merge.receipt));
const mergeJson = await get(merge.receipt_url + "?format=json");
const mergePayload = JSON.parse(mergeJson.body);
assert.equal(mergePayload.integrity, "valid");
assert.equal(mergePayload.receipt_sha256, merge.receipt_sha256);
const mergePage = await get(merge.receipt_url);
assert.match(mergePage.body, /AIONARA external merge receipt/);
const mergeBadge = await get(merge.receipt_url + "/badge.svg");
assert.match(mergeBadge.headers.get("content-type"), /image\/svg\+xml/);
assert.match(mergeBadge.body, /merge recorded/);
const duplicate = await post("/v1/receipts/from-merge", {repo:"modarresi1913/AIONARA",pr_number:79});
assert.equal(duplicate.receipt.receipt_id, merge.receipt.receipt_id);
assert.equal(duplicate.idempotent, true);

const cancelled = await post("/v1/receipts/from-workflow-run", {repo:"modarresi1913/AIONARA",run_id:53157392699});
assert.equal(cancelled.receipt.external_disposition.conclusion, "cancelled");
assert.equal(cancelled.receipt_sha256, hash(cancelled.receipt));
const cancelledJson = await get(cancelled.receipt_url + "?format=json");
assert.equal(JSON.parse(cancelledJson.body).integrity, "valid");
const cancelledPage = await get(cancelled.receipt_url);
assert.match(cancelledPage.body, /does not establish anything about the code/);
const cancelledBadge = await get(cancelled.receipt_url + "/badge.svg");
assert.match(cancelledBadge.body, /cancelled/);
assert.match(cancelledBadge.body, /#667085/);

console.log(JSON.stringify({
  preview:base,
  merge_receipt:{url:merge.receipt_url,sha256:merge.receipt_sha256,integrity:"valid",badge:"merge recorded",idempotent:duplicate.idempotent},
  cancelled_workflow_receipt:{url:cancelled.receipt_url,sha256:cancelled.receipt_sha256,integrity:"valid",badge:"cancelled"},
  checks:["GitHub merge source verified","SHA-256 recomputed","JSON verification valid","HTML verify page rendered","SVG badge rendered","duplicate merge idempotency","cancelled workflow receipt recorded without treating it as code failure"]
}, null, 2));
