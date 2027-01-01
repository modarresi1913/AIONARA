type Row = Record<string, any>;
interface Stmt {
  bind(...values: unknown[]): Stmt;
  first<T = Row>(): Promise<T | null>;
  run(): Promise<unknown>;
}
interface DB { prepare(sql: string): Stmt; }
interface Env { DB: DB; }

const canonical = (value: any): string => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]" :
  value && typeof value === "object" ? "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}" :
  JSON.stringify(value);
async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
const json = (body: unknown, status = 200): Response => Response.json(body, {
  status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" }
});
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
function validRepo(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 205 || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(value)) return false;
  return value.split("/").every(part => part !== "." && part !== "..");
}
async function allowRequest(db: DB, key: string): Promise<boolean> {
  const windowStart = Math.floor(Date.now() / 60_000) * 60;
  const row = await db.prepare(
    "INSERT INTO rate_limits(bucket_key,window_start,request_count) VALUES(?,?,1) " +
    "ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN rate_limits.window_start=excluded.window_start THEN rate_limits.request_count+1 ELSE 1 END,window_start=excluded.window_start RETURNING request_count"
  ).bind(key, windowStart).first<Row>();
  return !!row && Number(row.request_count) <= 12;
}
async function createFromMerge(request: Request, env: Env): Promise<Response> {
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return json({ error: "content_type_must_be_application_json" }, 400);
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 16_384) return json({ error: "request_too_large" }, 413);
  let input: any;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > 16_384) return json({ error: "request_too_large" }, 413);
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return json({ error: "invalid_json" }, 400); }
  if (!input || Array.isArray(input) || !validRepo(input.repo)) return json({ error: "repo_must_be_owner_slash_repository" }, 400);
  if (!Number.isSafeInteger(input.pr_number) || input.pr_number < 1 || input.pr_number > 2_147_483_647) {
    return json({ error: "pr_number_must_be_a_positive_integer" }, 400);
  }
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const bucket = await digest("aionara:github-merge-receipt:" + ip);
  if (!await allowRequest(env.DB, bucket)) return json({ error: "rate_limited", retry_after_seconds: 60 }, 429);

  const [owner, repository] = input.repo.split("/");
  const apiUrl = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" +
    encodeURIComponent(repository) + "/pulls/" + input.pr_number;
  let response: Response;
  try {
    response = await fetch(apiUrl, {
      method: "GET",
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "AIONARA-Receipt-Verifier" },
      redirect: "error",
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    return json({ error: "github_api_unavailable", retryable: true }, 502);
  }
  if (response.status === 404) return json({ error: "github_pull_request_not_found_or_not_public" }, 404);
  if (!response.ok) return json({ error: "github_api_rejected_request", upstream_status: response.status, retryable: response.status >= 500 || response.status === 429 }, 502);
  let pr: any;
  try { pr = await response.json(); } catch { return json({ error: "github_api_invalid_response" }, 502); }
  if (!pr || pr.merged !== true || typeof pr.merged_at !== "string" || !pr.merged_by ||
      typeof pr.merged_by.login !== "string" || !/^[0-9a-f]{40}$/i.test(pr.merge_commit_sha || "")) {
    return json({ error: "pull_request_not_confirmed_merged", external_disposition: "not_merged" }, 409);
  }

  const existing = await env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM external_merge_receipts WHERE repo_full_name=? AND pr_number=?")
    .bind(input.repo, input.pr_number).first<Row>();
  if (existing) {
    let receipt: any;
    try { receipt = JSON.parse(existing.receipt_json); } catch { return json({ error: "stored_receipt_corrupt" }, 500); }
    if (await digest(canonical(receipt)) !== existing.receipt_sha256) return json({ error: "stored_receipt_hash_mismatch" }, 500);
    return json({ receipt, receipt_sha256: existing.receipt_sha256, receipt_url: new URL("/v1/receipts/" + receipt.receipt_id, request.url).toString(), idempotent: true }, 200);
  }

  const mergedAtEpoch = Date.parse(pr.merged_at);
  if (!Number.isFinite(mergedAtEpoch)) return json({ error: "github_api_invalid_merge_timestamp" }, 502);
  const checkedAt = new Date().toISOString();
  const receipt = {
    schema_version: "aionara.external-merge-receipt/1.0",
    receipt_id: crypto.randomUUID(),
    issued_at: checkedAt,
    source: { provider: "github", repository: input.repo, pull_request_number: input.pr_number, pull_request_url: "https://github.com/" + owner + "/" + repository + "/pull/" + input.pr_number },
    external_disposition: {
      status: "merged",
      merged: true,
      merge_commit_sha: pr.merge_commit_sha.toLowerCase(),
      merged_by: pr.merged_by.login,
      merged_at: pr.merged_at
    },
    evidence: {
      method: "github_rest_pull_request_api",
      source_url: apiUrl,
      checked_at: checkedAt,
      assurance: "public_github_api_observation",
      limitations: [
        "The GitHub API response is not a cryptographic signature or independent timestamp attestation.",
        "This receipt records the public merge disposition; it does not assess code quality, test validity, or deployment."
      ]
    }
  };
  const receiptHash = await digest(canonical(receipt));
  const createdAt = new Date().toISOString();
  try {
    await env.DB.prepare(
      "INSERT INTO external_merge_receipts(receipt_id,repo_full_name,pr_number,merge_commit_sha,receipt_json,receipt_sha256,created_at) VALUES(?,?,?,?,?,?,?)"
    ).bind(receipt.receipt_id, input.repo, input.pr_number, receipt.external_disposition.merge_commit_sha,
      canonical(receipt), receiptHash, createdAt).run();
  } catch {
    // A concurrent duplicate may have won the unique (repo, PR) race; return that canonical record.
    const raced = await env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM external_merge_receipts WHERE repo_full_name=? AND pr_number=?")
      .bind(input.repo, input.pr_number).first<Row>();
    if (!raced) return json({ error: "receipt_persistence_failed" }, 500);
    const stored = JSON.parse(raced.receipt_json);
    return json({ receipt: stored, receipt_sha256: raced.receipt_sha256,
      receipt_url: new URL("/v1/receipts/" + stored.receipt_id, request.url).toString(), idempotent: true }, 200);
  }
  return json({ receipt, receipt_sha256: receiptHash,
    receipt_url: new URL("/v1/receipts/" + receipt.receipt_id, request.url).toString(), idempotent: false }, 201);
}
async function createFromWorkflowRun(request: Request, env: Env): Promise<Response> {
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return json({ error: "content_type_must_be_application_json" }, 400);
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 16_384) return json({ error: "request_too_large" }, 413);
  let input: any;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > 16_384) return json({ error: "request_too_large" }, 413);
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return json({ error: "invalid_json" }, 400); }
  if (!input || Array.isArray(input) || !validRepo(input.repo)) return json({ error: "repo_must_be_owner_slash_repository" }, 400);
  if (!Number.isSafeInteger(input.run_id) || input.run_id < 1 || input.run_id > 9_007_199_254_740_991) {
    return json({ error: "run_id_must_be_a_positive_integer" }, 400);
  }
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const bucket = await digest("aionara:github-merge-receipt:" + ip);
  if (!await allowRequest(env.DB, bucket)) return json({ error: "rate_limited", retry_after_seconds: 60 }, 429);
  const [owner, repository] = input.repo.split("/");
  const apiUrl = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" +
    encodeURIComponent(repository) + "/actions/runs/" + input.run_id;
  let response: Response;
  try {
    response = await fetch(apiUrl, {
      method: "GET",
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "AIONARA-Receipt-Verifier" },
      redirect: "error", signal: AbortSignal.timeout(8000)
    });
  } catch { return json({ error: "github_api_unavailable", retryable: true }, 502); }
  if (response.status === 404) return json({ error: "github_workflow_run_not_found_or_not_public" }, 404);
  if (!response.ok) return json({ error: "github_api_rejected_request", upstream_status: response.status, retryable: response.status >= 500 || response.status === 429 }, 502);
  let run: any;
  try { run = await response.json(); } catch { return json({ error: "github_api_invalid_response" }, 502); }
  const conclusions = ["success", "failure", "cancelled", "timed_out", "action_required", "neutral", "skipped", "stale"];
  if (!run || run.status !== "completed" || !conclusions.includes(run.conclusion) ||
      !/^[0-9a-f]{40}$/i.test(run.head_sha || "") || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    return json({ error: "workflow_run_not_completed_or_invalid", workflow_status: run?.status || null, conclusion: run?.conclusion || null }, 409);
  }
  const existing = await env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM external_workflow_receipts WHERE repo_full_name=? AND workflow_run_id=? AND run_attempt=?")
    .bind(input.repo, input.run_id, run.run_attempt).first<Row>();
  if (existing) {
    let receipt: any;
    try { receipt = JSON.parse(existing.receipt_json); } catch { return json({ error: "stored_receipt_corrupt" }, 500); }
    if (await digest(canonical(receipt)) !== existing.receipt_sha256) return json({ error: "stored_receipt_hash_mismatch" }, 500);
    return json({ receipt, receipt_sha256: existing.receipt_sha256, receipt_url: new URL("/v1/receipts/" + receipt.receipt_id, request.url).toString(), idempotent: true }, 200);
  }
  const checkedAt = new Date().toISOString();
  const receipt = {
    schema_version: "aionara.external-workflow-run-receipt/1.0",
    receipt_id: crypto.randomUUID(),
    issued_at: checkedAt,
    source: {
      provider: "github", repository: input.repo, workflow_run_id: input.run_id,
      run_attempt: run.run_attempt, workflow_name: run.name || run.display_title || "GitHub Actions workflow",
      event: run.event || "unknown", head_sha: run.head_sha.toLowerCase(),
      workflow_run_url: "https://github.com/" + owner + "/" + repository + "/actions/runs/" + input.run_id
    },
    external_disposition: {
      status: run.conclusion, workflow_status: run.status, conclusion: run.conclusion,
      completed_at: run.updated_at || null
    },
    evidence: {
      method: "github_rest_actions_workflow_run_api", source_url: apiUrl, checked_at: checkedAt,
      assurance: "public_github_api_observation",
      limitations: [
        "The GitHub API response is not a cryptographic signature or independent timestamp attestation.",
        "A workflow conclusion records the runner's reported outcome; it does not prove that the tests or probes were well-designed or truthful."
      ]
    }
  };
  const receiptHash = await digest(canonical(receipt));
  try {
    await env.DB.prepare(
      "INSERT INTO external_workflow_receipts(receipt_id,repo_full_name,workflow_run_id,run_attempt,conclusion,head_sha,receipt_json,receipt_sha256,created_at) VALUES(?,?,?,?,?,?,?,?,?)"
    ).bind(receipt.receipt_id, input.repo, input.run_id, run.run_attempt, run.conclusion,
      run.head_sha.toLowerCase(), canonical(receipt), receiptHash, checkedAt).run();
  } catch {
    const raced = await env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM external_workflow_receipts WHERE repo_full_name=? AND workflow_run_id=? AND run_attempt=?")
      .bind(input.repo, input.run_id, run.run_attempt).first<Row>();
    if (!raced) return json({ error: "receipt_persistence_failed" }, 500);
    const stored = JSON.parse(raced.receipt_json);
    return json({ receipt: stored, receipt_sha256: raced.receipt_sha256,
      receipt_url: new URL("/v1/receipts/" + stored.receipt_id, request.url).toString(), idempotent: true }, 200);
  }
  return json({ receipt, receipt_sha256: receiptHash,
    receipt_url: new URL("/v1/receipts/" + receipt.receipt_id, request.url).toString(), idempotent: false }, 201);
}
async function loadStoredReceipt(env: Env, id: string): Promise<Row | null> {
  const merge = await env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM external_merge_receipts WHERE receipt_id=?").bind(id).first<Row>();
  if (merge) return merge;
  return env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM external_workflow_receipts WHERE receipt_id=?").bind(id).first<Row>();
}
async function readReceipt(request: Request, env: Env, id: string): Promise<Response> {
  const row = await loadStoredReceipt(env, id);
  if (!row) return json({ error: "receipt_not_found" }, 404);
  let receipt: any;
  try { receipt = JSON.parse(row.receipt_json); } catch { return json({ error: "stored_receipt_corrupt" }, 500); }
  const actual = await digest(canonical(receipt));
  const valid = actual === row.receipt_sha256;
  const url = new URL(request.url);
  if (url.searchParams.get("format") === "json") {
    return json({ receipt, receipt_sha256: row.receipt_sha256, integrity: valid ? "valid" : "invalid" }, valid ? 200 : 500);
  }
  const source = receipt.source || {}, disposition = receipt.external_disposition || {};
  const receiptTitle = source.pull_request_number !== undefined ? "AIONARA external merge receipt" : "AIONARA workflow-run receipt";
  const detailRows = source.pull_request_number !== undefined
    ? `<dt>Pull request</dt><dd><a href="${escapeHtml(source.pull_request_url)}">#${escapeHtml(source.pull_request_number)}</a></dd><dt>Merged by</dt><dd>${escapeHtml(disposition.merged_by)}</dd><dt>Merged at</dt><dd>${escapeHtml(disposition.merged_at)}</dd><dt>Merge commit</dt><dd><code>${escapeHtml(disposition.merge_commit_sha)}</code></dd>`
    : `<dt>Workflow run</dt><dd><a href="${escapeHtml(source.workflow_run_url)}">Run #${escapeHtml(source.workflow_run_id)}</a></dd><dt>Workflow</dt><dd>${escapeHtml(source.workflow_name)}</dd><dt>Run attempt</dt><dd>${escapeHtml(source.run_attempt)}</dd><dt>Event</dt><dd>${escapeHtml(source.event)}</dd><dt>Conclusion</dt><dd>${escapeHtml(disposition.conclusion)}</dd><dt>Head commit</dt><dd><code>${escapeHtml(source.head_sha)}</code></dd>`;
  const curl = "curl -fsS '" + url.origin + "/v1/receipts/" + encodeURIComponent(id) + "?format=json' | jq -e '.integrity == \"valid\"'";
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AIONARA receipt ${escapeHtml(id)}</title><style>body{font:16px/1.55 system-ui,sans-serif;max-width:760px;margin:48px auto;padding:0 20px;color:#18202a}h1{font-size:1.6rem}.status{padding:10px 14px;border:1px solid #aab4bf;border-radius:8px;display:inline-block}dt{font-weight:650;margin-top:18px}dd{margin:2px 0;overflow-wrap:anywhere}code{background:#f1f3f5;padding:3px 6px;border-radius:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f7f8;padding:14px;border-radius:8px}a{color:#145da0}</style><h1>${receiptTitle}</h1><p class="status">${valid ? "Integrity check: valid" : "Integrity check: FAILED"}</p><dl><dt>Repository</dt><dd><a href="https://github.com/${escapeHtml(source.repository)}">${escapeHtml(source.repository)}</a></dd>${detailRows}<dt>External disposition</dt><dd>${escapeHtml(disposition.status)}</dd>${disposition.conclusion === "cancelled" ? '<p class="note">A cancelled run is often superseded by a newer push; it does not establish anything about the code.</p>' : ""}<dt>Receipt SHA-256</dt><dd><code>${escapeHtml(row.receipt_sha256)}</code></dd><dt>Evidence source</dt><dd><a href="${escapeHtml(receipt.evidence?.source_url)}">GitHub REST API</a></dd></dl><h2>Re-check this stored receipt</h2><pre>${escapeHtml(curl)}</pre><p>Scope: this records GitHub's public API merge fields and checks the stored receipt digest. It does not attest to code quality, test correctness, deployment, or a cryptographically signed GitHub statement.</p><p><a href="?format=json">Machine-readable receipt</a></p></html>`;
  return new Response(html, { status: valid ? 200 : 500, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", "x-frame-options": "DENY" } });
}
async function badge(id: string, env: Env): Promise<Response> {
  const row = await loadStoredReceipt(env, id);
  if (!row) return json({ error: "receipt_not_found" }, 404);
  let receipt: any;
  try { receipt = JSON.parse(row.receipt_json); } catch { return json({ error: "stored_receipt_corrupt" }, 500); }
  if (await digest(canonical(receipt)) !== row.receipt_sha256) return json({ error: "stored_receipt_hash_mismatch" }, 500);
  const conclusion = String(receipt.external_disposition?.conclusion || receipt.external_disposition?.status || "inconclusive");
  const badgeStates: Record<string, { label: string; color: string }> = {
    merged: { label: "merge recorded", color: "#287a55" },
    success: { label: "passed", color: "#287a55" },
    failure: { label: "failed", color: "#b42318" },
    cancelled: { label: "cancelled", color: "#667085" },
    timed_out: { label: "timed out", color: "#b7791f" },
    action_required: { label: "action required", color: "#667085" },
    neutral: { label: "neutral", color: "#667085" },
    skipped: { label: "skipped", color: "#667085" },
    stale: { label: "stale", color: "#667085" }
  };
  const state = badgeStates[conclusion] || { label: "inconclusive", color: "#667085" };
  const label = receipt.schema_version === "aionara.external-merge-receipt/1.0" ? "merge recorded" : state.label;
  const status = "GitHub";
  const width = 126 + label.length * 5.7;
  const aria = "GitHub: " + label;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${aria}"><title>${aria}</title><rect width="${width}" height="20" rx="3" fill="#555"/><rect x="49" width="${width-49}" height="20" rx="3" fill="${state.color}"/><path fill="${state.color}" d="M49 0h5v20h-5z"/><g fill="#fff" font-family="Verdana,sans-serif" font-size="11"><text x="24.5" y="14" text-anchor="middle">${status}</text><text x="52" y="14">${label}</text></g></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
}
export async function handleExternalReceipt(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/v1/receipts/from-merge" && request.method === "POST") return createFromMerge(request, env);
  if (url.pathname === "/v1/receipts/from-workflow-run" && request.method === "POST") return createFromWorkflowRun(request, env);
  const match = url.pathname.match(/^\/v1\/receipts\/([0-9a-f-]{36})(\/badge\.svg)?$/);
  if (!match || request.method !== "GET") return null;
  if (match[2]) return badge(match[1], env);
  return readReceipt(request, env, match[1]);
}
