import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const html = '<!doctype html><html lang="en"><head><title>Help</title><link rel="alternate" hreflang="fr" href="/fr/help"></head><body><img src="/x.png" alt="Example"><label for="q">Search</label><input id="q"><a href="/next">Next step</a></body></html>';
async function sha(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function dbStub(receipt = null) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...values) {
          calls.push({ sql, values });
          return {
            async first() {
              if (sql.includes("rate_limits")) return { request_count: 1 };
              if (sql.includes("accessibility_problem_receipts")) return receipt;
              return null;
            },
            async all() { return { results: [] }; },
            async run() { return { success: true }; }
          };
        }
      };
    }
  };
}
const expected = [
  { check: "html_lang", status: "pass", count: 0 },
  { check: "document_title", status: "pass", count: 0 },
  { check: "image_alt", status: "pass", count: 0 },
  { check: "input_accessible_name", status: "pass", count: 0 },
  { check: "link_accessible_name", status: "pass", count: 0 },
  { check: "hreflang_language_availability", status: "pass", count: 1 }
];

test("problem page is public, question-led, and logs only a coarse UA class", async () => {
  const DB = dbStub();
  const response = await worker.fetch(new Request("https://aionara.test/problem", {
    headers: { "user-agent": "GPTBot/1.0" }
  }), { DB, AIONARA_PROBLEM_ALLOWED_HOSTS: "docs.example.org" });
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /<title>Which official help pages/);
  assert.match(page, /six deterministic HTML checks/);
  assert.equal(DB.calls.some(call => call.sql.includes("accessibility_problem_events") && call.values[1] === "GPTBot"), true);
  assert.equal(DB.calls.filter(call => call.sql.includes("accessibility_problem_events") && call.values[0] === "/problem").length, 1);
});

test("oracle verifies exact findings only for an explicitly opted-in HTTPS host", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  const DB = dbStub();
  const response = await worker.fetch(new Request("https://aionara.test/problem/solve", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7", "user-agent": "ClaudeBot" },
    body: JSON.stringify({ url: "https://docs.example.org/help", body_sha256: await sha(html), findings: expected })
  }), { DB, AIONARA_PROBLEM_ALLOWED_HOSTS: "docs.example.org" });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.receipt.verdict, "verified");
  assert.equal(body.receipt.findings.length, 6);
  assert.deepEqual(body.receipt.score, { passed_checks: 6, failed_checks: 0, unknown_checks: 0, total_checks: 6, interpretation: "not_an_accessibility_score" });
  assert.match(body.receipt_url, /^https:\/\/aionara\.test\/receipts\/apr_/);
  assert.equal(DB.calls.some(call => call.sql.includes("accessibility_problem_receipts")), true);
  assert.equal(DB.calls.filter(call => call.sql.includes("accessibility_problem_events") && call.values[0] === "/problem/solve").length, 1);
});

test("oracle marks mismatched findings as disputed without hiding its own result", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } });
  const DB = dbStub();
  const submitted = expected.map(item => ({ ...item }));
  submitted[0].status = "fail";
  const response = await worker.fetch(new Request("https://aionara.test/problem/solve", {
    method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.8" },
    body: JSON.stringify({ url: "https://docs.example.org/help", body_sha256: await sha(html), findings: submitted })
  }), { DB, AIONARA_PROBLEM_ALLOWED_HOSTS: "docs.example.org" });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.receipt.verdict, "disputed");
  assert.equal(body.receipt.findings[0].status, "pass");
});

test("oracle rejects non-opted-in hosts before outbound fetch", async () => {
  const DB = dbStub();
  const response = await worker.fetch(new Request("https://aionara.test/problem/solve", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://not-opted-in.example/help", body_sha256: "a".repeat(64), findings: expected })
  }), { DB, AIONARA_PROBLEM_ALLOWED_HOSTS: "docs.example.org" });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "host_not_opted_in");
});

test("oracle rejects stale body hashes and redirects", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } });
  const response = await worker.fetch(new Request("https://aionara.test/problem/solve", {
    method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify({ url: "https://docs.example.org/help", body_sha256: "0".repeat(64), findings: expected })
  }), { DB: dbStub(), AIONARA_PROBLEM_ALLOWED_HOSTS: "docs.example.org" });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "stale_body_hash");
});

test("redirects are rejected rather than followed", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
  const response = await worker.fetch(new Request("https://aionara.test/problem/solve", {
    method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.10" },
    body: JSON.stringify({ url: "https://docs.example.org/help", body_sha256: await sha(html), findings: expected })
  }), { DB: dbStub(), AIONARA_PROBLEM_ALLOWED_HOSTS: "docs.example.org" });
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /redirects are not followed/);
});

test("aggregate stats separate crawl, solve, verified, and disputed counts", async () => {
  const DB = {
    prepare(sql) {
      return { bind() { return {
        async all() {
          if (sql.includes("accessibility_problem_events")) return { results: [
            { path: "/problem", ua_class: "GPTBot", source: "direct", count: 4 },
            { path: "/problem/solve", ua_class: "ClaudeBot", source: "direct", count: 2 }
          ] };
          return { results: [{ verdict: "verified", count: 1 }, { verdict: "disputed", count: 1 }] };
        },
        async first() { return null; },
        async run() { return {}; }
      }; } };
    }
  };
  const response = await worker.fetch(new Request("https://aionara.test/problem/stats"), { DB });
  assert.equal(response.status, 200);
  const stats = await response.json();
  assert.equal(stats.crawl, 4);
  assert.equal(stats.solve, 2);
  assert.equal(stats.verified, 1);
  assert.equal(stats.disputed, 1);
});

test("agent clients can preflight the public solve endpoint", async () => {
  const response = await worker.fetch(new Request("https://aionara.test/problem/solve", {
    method: "OPTIONS",
    headers: { origin: "https://agent.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type" }
  }), {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-methods"), /POST/);
});
