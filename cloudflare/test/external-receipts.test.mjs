import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

function mockDb() {
  const receipts = new Map(), byPr = new Map();
  return {
    receipts,
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: 1 };
          if (sql.includes("FROM external_merge_receipts WHERE repo_full_name")) {
            const row = byPr.get(this.values[0] + "#" + this.values[1]); return row || null;
          }
          if (sql.includes("FROM external_workflow_receipts WHERE repo_full_name")) {
            const row = byPr.get("workflow:" + this.values.join("#")); return row || null;
          }
          if (sql.includes("FROM external_workflow_receipts WHERE receipt_id")) return receipts.get(this.values[0]) || null;
          if (sql.includes("FROM external_merge_receipts WHERE receipt_id")) return receipts.get(this.values[0]) || null;
          throw new Error("unexpected SQL: " + sql);
        },
        async run() {
          if (sql.includes("INSERT INTO external_merge_receipts")) {
            const [id, repo, number, sha, payload, hash] = this.values;
            const key = repo + "#" + number;
            if (byPr.has(key)) throw new Error("unique constraint");
            const row = { receipt_json: payload, receipt_sha256: hash };
            receipts.set(id, row); byPr.set(key, row); return { success: true };
          }
          if (sql.includes("INSERT INTO external_workflow_receipts")) {
            const [id, repo, runId, attempt, conclusion, headSha, payload, hash] = this.values;
            const key = "workflow:" + [repo, runId, attempt].join("#");
            if (byPr.has(key)) throw new Error("unique constraint");
            const row = { receipt_json: payload, receipt_sha256: hash };
            receipts.set(id, row); byPr.set(key, row); return { success: true };
          }
          throw new Error("unexpected SQL: " + sql);
        }
      };
    }
  };
}
const pr = {
  merged: true, merged_at: "2026-12-31T12:00:00Z", merged_by: { login: "maintainer" },
  merge_commit_sha: "a".repeat(40), html_url: "https://github.com/acme/demo/pull/7"
};
const originalFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = originalFetch; });

test("from-merge records only GitHub-confirmed merged pull requests", async () => {
  const db = mockDb();
  globalThis.fetch = async () => new Response(JSON.stringify(pr), { status: 200 });
  const response = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-merge", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "acme/demo", pr_number: 7 })
  }), { DB: db });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.receipt.external_disposition.merged, true);
  assert.equal(body.receipt.external_disposition.merged_by, "maintainer");
  assert.match(body.receipt_sha256, /^[0-9a-f]{64}$/);
  assert.match(body.receipt_url, /\/v1\/receipts\/[0-9a-f-]{36}$/);
  const duplicate = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-merge", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "acme/demo", pr_number: 7 })
  }), { DB: db });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).idempotent, true);
});

test("from-merge rejects a pull request not marked merged by GitHub", async () => {
  const db = mockDb();
  globalThis.fetch = async () => new Response(JSON.stringify({ ...pr, merged: false, merged_at: null }), { status: 200 });
  const response = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-merge", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "acme/demo", pr_number: 7 })
  }), { DB: db });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "pull_request_not_confirmed_merged");
});

test("from-merge rejects malformed repositories and PR numbers before upstream fetch", async () => {
  const db = mockDb();
  globalThis.fetch = async () => { throw new Error("must not fetch"); };
  const response = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-merge", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "../evil", pr_number: 7 })
  }), { DB: db });
  assert.equal(response.status, 400);
});

test("receipt page and JSON verification recompute the stored digest", async () => {
  const db = mockDb();
  globalThis.fetch = async () => new Response(JSON.stringify(pr), { status: 200 });
  const created = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-merge", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "acme/demo", pr_number: 7 })
  }), { DB: db });
  const createdBody = await created.json();
  const id = createdBody.receipt.receipt_id;
  const page = await worker.fetch(new Request("https://aionara.test/v1/receipts/" + id), { DB: db });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /AIONARA external merge receipt/);
  const machine = await worker.fetch(new Request("https://aionara.test/v1/receipts/" + id + "?format=json"), { DB: db });
  assert.equal(machine.status, 200);
  assert.equal((await machine.json()).integrity, "valid");
  const svg = await worker.fetch(new Request("https://aionara.test/v1/receipts/" + id + "/badge.svg"), { DB: db });
  assert.equal(svg.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.match(await svg.text(), /merge recorded/);
});

test("workflow receipts preserve all known conclusions and render non-success badges accurately", async () => {
  const cases = [
    ["success", "passed", "#287a55"],
    ["failure", "failed", "#b42318"],
    ["cancelled", "cancelled", "#667085"],
    ["timed_out", "timed out", "#b7791f"],
    ["neutral", "neutral", "#667085"],
    ["skipped", "skipped", "#667085"],
    ["action_required", "action required", "#667085"],
    ["stale", "stale", "#667085"]
  ];
  for (const [conclusion, label, color] of cases) {
    const db = mockDb();
    const run = {
      status: "completed", conclusion, run_attempt: 1, head_sha: "b".repeat(40),
      name: "CI", event: "push", updated_at: "2027-01-01T10:00:00Z"
    };
    globalThis.fetch = async () => new Response(JSON.stringify(run), { status: 200 });
    const response = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-workflow-run", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo: "acme/demo", run_id: 88 })
    }), { DB: db });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.receipt.external_disposition.conclusion, conclusion);
    assert.equal(body.receipt.external_disposition.status, conclusion);
    assert.match(body.receipt_sha256, /^[0-9a-f]{64}$/);
    const page = await worker.fetch(new Request(body.receipt_url), { DB: db });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, new RegExp("<dd>" + conclusion + "</dd>"));
    if (conclusion === "cancelled") assert.match(html, /does not establish anything about the code/);
    const badge = await worker.fetch(new Request(body.receipt_url + "/badge.svg"), { DB: db });
    assert.equal(badge.status, 200);
    const svg = await badge.text();
    assert.match(svg, new RegExp('fill="' + color.replace("#", "\\#") + '"'));
    assert.match(svg, new RegExp(">" + label + "</text>"));
  }
});

test("unknown workflow conclusions are rejected, never coerced to failure", async () => {
  const db = mockDb();
  globalThis.fetch = async () => new Response(JSON.stringify({
    status: "completed", conclusion: "future_unknown_value", run_attempt: 1, head_sha: "d".repeat(40)
  }), { status: 200 });
  const response = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-workflow-run", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "acme/demo", run_id: 90 })
  }), { DB: db });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "workflow_run_not_completed_or_invalid");
});

test("workflow-run receipt refuses incomplete runs", async () => {
  const db = mockDb();
  globalThis.fetch = async () => new Response(JSON.stringify({
    status: "in_progress", conclusion: null, run_attempt: 1, head_sha: "c".repeat(40)
  }), { status: 200 });
  const response = await worker.fetch(new Request("https://aionara.test/v1/receipts/from-workflow-run", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ repo: "acme/demo", run_id: 89 })
  }), { DB: db });
  assert.equal(response.status, 409);
});
