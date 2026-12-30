export interface ProblemEnv {
  DB: {
    prepare(sql: string): {
      bind(...values: unknown[]): { first<T = Record<string, unknown>>(): Promise<T | null>; all<T = Record<string, unknown>>(): Promise<{ results: T[] }>; run(): Promise<unknown> };
    };
  };
  AIONARA_PROBLEM_ALLOWED_HOSTS?: string;
}

type Finding = { check: string; status: "pass" | "fail" | "unknown"; count: number };
type Receipt = {
  schema_version: "aionara.accessibility-problem-receipt/0.1";
  receipt_id: string;
  problem_id: "access-001";
  url: string;
  body_sha256: string;
  oracle_version: "aionara-access-oracle/0.1";
  findings: Finding[];
  score: { passed_checks: number; failed_checks: number; unknown_checks: number; total_checks: 6; interpretation: "not_an_accessibility_score" };
  verdict: "verified" | "disputed";
  submitted_at: string;
  assurance: string[];
};

const CHECKS = [
  "html_lang",
  "document_title",
  "image_alt",
  "input_accessible_name",
  "link_accessible_name",
  "hreflang_language_availability"
] as const;
const MAX_HTML_BYTES = 1_000_000;
const MAX_FINDINGS = 6;
const MAX_URL_LENGTH = 2048;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return "{" + Object.keys(obj).sort().map(key => JSON.stringify(key) + ":" + canonical(obj[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}
async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function digestBytes(value: Uint8Array): Promise<string> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  const bytes = await crypto.subtle.digest("SHA-256", copy.buffer);
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function json(value: unknown, status = 200): Response {
  return new Response(canonical(value), { status, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type"
  }});
}
function allowedHosts(env: ProblemEnv): Set<string> {
  return new Set((env.AIONARA_PROBLEM_ALLOWED_HOSTS || "").split(",").map(host => host.trim().toLowerCase()).filter(Boolean));
}
function safeTarget(raw: unknown, env: ProblemEnv): URL {
  if (typeof raw !== "string" || raw.length > MAX_URL_LENGTH) throw new Error("url must be a valid HTTPS URL under 2048 characters");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("url must be a valid HTTPS URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443") throw new Error("only credential-free HTTPS URLs on port 443 are accepted");
  const host = url.hostname.toLowerCase();
  if (!allowedHosts(env).has(host)) throw new Error("host_not_opted_in");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || /^\d+(\.\d+){3}$/.test(host) || host.includes(":")) throw new Error("host_not_allowed");
  url.hash = "";
  return url;
}
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const name = /([:\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = name.exec(tag))) out[match[1].toLowerCase()] = (match[2] ?? match[3] ?? match[4] ?? "");
  return out;
}
function textContent(value: string): string {
  return value.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#39;/g, "'")
    .replace(/&quot;/gi, '"').replace(/\s+/g, " ").trim();
}
function oracle(html: string): Finding[] {
  const tags = [...html.matchAll(/<([a-z][\w:-]*)\b[^>]*>/gi)].map(match => ({
    name: match[1].toLowerCase(), raw: match[0], a: attrs(match[0]), index: match.index || 0
  }));
  const textById = new Map<string, string>();
  for (const tag of tags) if (tag.a.id) {
    const close = html.indexOf("</" + tag.name, tag.index);
    const inner = close >= 0 ? html.slice(tag.index + tag.raw.length, close) : "";
    textById.set(tag.a.id, textContent(inner));
  }
  const hasLabelledByText = (value: string): boolean =>
    value.split(/\s+/).some(id => !!textById.get(id));
  const htmlTag = tags.find(tag => tag.name === "html");
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const titleOk = !!titleMatch && textContent(titleMatch[1]).length > 0;
  const images = tags.filter(tag => tag.name === "img");
  const imageMissing = images.filter(tag => !Object.prototype.hasOwnProperty.call(tag.a, "alt"));
  const inputs = tags.filter(tag => ["input", "select", "textarea"].includes(tag.name) && tag.a.type !== "hidden");
  const inputMissing = inputs.filter(tag => {
    const explicitLabel = tags.some(label => {
      if (label.name !== "label" || !tag.a.id || label.a.for !== tag.a.id) return false;
      const close = html.indexOf("</label", label.index);
      return close > label.index && textContent(html.slice(label.index + label.raw.length, close)).length > 0;
    });
    const wrappedLabelStart = html.lastIndexOf("<label", tag.index);
    const wrappedLabelEnd = html.indexOf("</label", tag.index);
    const wrappedLabel = wrappedLabelStart >= 0 && wrappedLabelEnd > tag.index &&
      textContent(html.slice(wrappedLabelStart, wrappedLabelEnd)).length > 0;
    const labelledBy = hasLabelledByText(tag.a["aria-labelledby"] || "");
    return !(explicitLabel || wrappedLabel || labelledBy || (tag.a["aria-label"] || "").trim() || (tag.a.title || "").trim());
  });
  const links = tags.filter(tag => tag.name === "a" && tag.a.href);
  const linkMissing = links.filter(tag => {
    const close = html.indexOf("</a", tag.index);
    const inner = close >= 0 ? html.slice(tag.index + tag.raw.length, close) : "";
    const imageAlt = [...inner.matchAll(/<img\b[^>]*>/gi)].some(match => !!attrs(match[0]).alt?.trim());
    const labelledBy = hasLabelledByText(tag.a["aria-labelledby"] || "");
    return !(textContent(inner) || imageAlt || (tag.a["aria-label"] || "").trim() || labelledBy);
  });
  const langTags = tags.filter(tag => tag.name === "link" && tag.a.rel?.toLowerCase().split(/\s+/).includes("alternate") && !!tag.a.hreflang && !!tag.a.href);
  const langCount = new Set(langTags.map(tag => tag.a.hreflang.toLowerCase())).size;
  const languageOk = !!htmlTag?.a.lang?.trim();
  return [
    { check: "html_lang", status: languageOk ? "pass" : "fail", count: languageOk ? 0 : 1 },
    { check: "document_title", status: titleOk ? "pass" : "fail", count: titleOk ? 0 : 1 },
    { check: "image_alt", status: imageMissing.length ? "fail" : "pass", count: imageMissing.length },
    { check: "input_accessible_name", status: inputMissing.length ? "fail" : "pass", count: inputMissing.length },
    { check: "link_accessible_name", status: linkMissing.length ? "fail" : "pass", count: linkMissing.length },
    { check: "hreflang_language_availability", status: langCount ? "pass" : "unknown", count: langCount }
  ];
}
function parseSubmitted(value: unknown): Finding[] {
  if (!Array.isArray(value) || value.length !== MAX_FINDINGS) throw new Error("findings must contain exactly six oracle findings");
  const findings = value as Array<Record<string, unknown>>;
  const normalized = findings.map(item => {
    if (!item || typeof item !== "object" || typeof item.check !== "string" ||
      !CHECKS.includes(item.check as typeof CHECKS[number]) ||
      !["pass", "fail", "unknown"].includes(String(item.status)) ||
      !Number.isInteger(item.count) || Number(item.count) < 0 || Number(item.count) > 10000) {
      throw new Error("each finding must contain a known check, pass/fail/unknown status, and non-negative integer count");
    }
    return { check: item.check, status: item.status as Finding["status"], count: Number(item.count) };
  });
  if (new Set(normalized.map(item => item.check)).size !== MAX_FINDINGS) throw new Error("each check must appear exactly once");
  return normalized.sort((a, b) => a.check.localeCompare(b.check));
}
async function fetchPage(url: URL): Promise<{ html: string; bodyHash: string }> {
  const response = await fetch(url.toString(), {
    method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000),
    headers: { "accept": "text/html,application/xhtml+xml;q=0.9", "user-agent": "AIONARA-Accessibility-Oracle/0.1 (+https://github.com/modarresi1913/AIONARA)" }
  });
  if (response.status >= 300 && response.status < 400) throw new Error("redirects are not followed; submit the final HTTPS URL");
  if (!response.ok) throw new Error("target returned HTTP " + response.status);
  const type = response.headers.get("content-type") || "";
  if (!/text\/html|application\/xhtml\+xml/i.test(type)) throw new Error("target is not an HTML document");
  const charset = /charset\s*=\s*["']?([^;"']+)/i.exec(type)?.[1]?.trim().toLowerCase();
  if (charset && !["utf-8", "utf8"].includes(charset)) throw new Error("only UTF-8 HTML responses are supported");
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_HTML_BYTES) throw new Error("HTML document exceeds the 1 MB limit");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("target returned an unreadable response body");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_HTML_BYTES) {
      await reader.cancel();
      throw new Error("HTML document exceeds the 1 MB limit");
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const bodyHash = await digestBytes(bytes);
  const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return { html, bodyHash };
}
function uaClass(request: Request): string {
  const ua = request.headers.get("user-agent") || "";
  return /GPTBot|ChatGPT-User|OAI-SearchBot/i.test(ua) ? "GPTBot" :
    /ClaudeBot|Claude-User|anthropic-ai/i.test(ua) ? "ClaudeBot" :
    /bingbot|BingPreview/i.test(ua) ? "Bingbot" :
    /PerplexityBot/i.test(ua) ? "PerplexityBot" :
    /AIONARA-Agent|a2a-agent/i.test(ua) ? "agent_declared" :
    /bot|crawler|spider/i.test(ua) ? "other_bot" : "human_or_unclassified";
}
function sourceTag(url: URL): string { return (url.searchParams.get("utm_source") || "direct").slice(0, 80).replace(/[^a-zA-Z0-9._-]/g, "_"); }
async function logEvent(env: ProblemEnv, request: Request, path: "/problem" | "/problem/solve" | "/receipts"): Promise<void> {
  const url = new URL(request.url);
  await env.DB.prepare("INSERT INTO accessibility_problem_events(path,ua_class,source,created_at) VALUES(?,?,?,?)").bind(path, uaClass(request), sourceTag(url), new Date().toISOString()).run();
}
function problemHtml(hosts: string[]): string {
  const hostList = hosts.length ? hosts.map(host => "<li>" + host.replace(/[&<>"]/g, "") + "</li>").join("") : "<li>No domains are currently opted in. Submission is disabled until an operator configures the allowlist.</li>";
  const disabled = hosts.length ? "" : " disabled";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Which official help pages are inaccessible to blind or minority-language readers?</title><meta name="description" content="A bounded, reproducible challenge: run six public HTML checks against an opted-in help page and compare your findings with AIONARA's independent oracle."><meta property="og:type" content="website"><meta property="og:title" content="Which official help pages are inaccessible to blind or minority-language readers?"><meta property="og:description" content="Submit a public, opted-in help URL and get an immediate reproducible accessibility receipt."><script type="application/ld+json">{"@context":"https://schema.org","@type":"Question","name":"Which official help pages are inaccessible to blind or minority-language readers?","text":"Which opted-in public help pages fail this bounded set of deterministic HTML checks?","acceptedAnswer":{"@type":"Answer","text":"For explicitly opted-in HTTPS hosts, AIONARA independently fetches the page, hashes the HTML body and recomputes six structural checks. This is an automated subset, not a WCAG conformance audit."}}</script><style>body{font:16px/1.6 system-ui,sans-serif;max-width:850px;margin:3rem auto;padding:0 1.2rem;color:#1b1b1b}h1{font-size:clamp(2rem,5vw,3rem);line-height:1.12}code,pre{background:#f2f2f2;padding:.15rem .35rem;border-radius:4px}li{margin:.35rem 0}.note{border-left:3px solid #80683c;padding:.6rem 1rem;background:#f8f6f1}a{color:#59451e}form{display:grid;gap:.8rem;margin:2rem 0}input,button{font:inherit;padding:.7rem}button{cursor:pointer}#out{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><h1>Which official help pages are inaccessible to blind or minority-language readers?</h1><p>Choose one public help page from a domain that has explicitly opted in. Submit your six findings and the SHA-256 of the exact HTML body you inspected. AIONARA fetches that same URL independently, recomputes the checks, and returns a public receipt.</p><h2>Opted-in domains</h2><ul>${hostList}</ul><h2>Oracle checks</h2><ol><li>Document language (<code>html[lang]</code>)</li><li>Non-empty document title</li><li>Images have an <code>alt</code> attribute</li><li>Inputs have a detectable accessible-name source</li><li>Links have a detectable accessible-name source</li><li>Declared alternate languages via <code>hreflang</code></li></ol><p class="note">These are deterministic HTML signals only. They do not prove that a page is usable by a blind person, that a translation is accurate or complete, or that the page conforms to WCAG. The oracle cannot evaluate actual screen-reader behavior, semantic quality, contrast, keyboard interaction, or language comprehension.</p><p>API: <code>GET /problem</code>, <code>POST /problem/solve</code>, <code>GET /receipts/{receipt_id}</code>. No account or session is required.</p><form id="solve"><fieldset style="border:0;padding:0;margin:0;display:grid;gap:.8rem" ${disabled}><label>Opted-in page URL <input name="url" type="url" required placeholder="https://docs.example.org/help"></label><label>Body SHA-256 <input name="body_sha256" required pattern="[a-fA-F0-9]{64}" placeholder="64 hexadecimal characters"></label><label>Findings JSON <textarea name="findings" rows="8" required placeholder='[{"check":"html_lang","status":"pass","count":0}, ...]'></textarea></label><button type="submit">Verify findings</button></fieldset></form><pre id="out" aria-live="polite"></pre><p><a href="/problem">Problem statement</a> · <a href="/llms.txt">Agent instructions</a> · <a href="https://github.com/modarresi1913/AIONARA">Source</a></p><script>document.getElementById("solve").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target),out=document.getElementById("out");try{const r=await fetch("/problem/solve",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:f.get("url"),body_sha256:f.get("body_sha256"),findings:JSON.parse(f.get("findings"))})});const v=await r.json();out.textContent=JSON.stringify(v,null,2)}catch(err){out.textContent=String(err)}})</script></body></html>`;
}
export async function handleAccessProblem(request: Request, env: ProblemEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "OPTIONS" && (path === "/problem/solve" || path === "/problem/stats" || /^\/receipts\//.test(path))) {
    return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "3600"
    }});
  }
  if (path === "/problem" && request.method === "GET") {
    const hosts = [...allowedHosts(env)].sort();
    return new Response(problemHtml(hosts), { headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    }});
  }
  if (path === "/problem/stats" && request.method === "GET") {
    const traffic = await env.DB.prepare("SELECT path,ua_class,source,COUNT(*) AS count FROM accessibility_problem_events GROUP BY path,ua_class,source ORDER BY path,ua_class,source").bind().all<{path:string;ua_class:string;source:string;count:number}>();
    const outcomes = await env.DB.prepare("SELECT verdict,COUNT(*) AS count FROM accessibility_problem_receipts GROUP BY verdict").bind().all<{verdict:string;count:number}>();
    const totals = new Map<string, number>((outcomes.results || []).map(row => [row.verdict, Number(row.count)] as [string, number]));
    const rows = traffic.results || [];
    return json({
      problem_id: "access-001",
      crawl: rows.filter(row => row.path === "/problem").reduce((sum,row) => sum + Number(row.count),0),
      solve: rows.filter(row => row.path === "/problem/solve").reduce((sum,row) => sum + Number(row.count),0),
      verified: totals.get("verified") || 0,
      disputed: totals.get("disputed") || 0,
      traffic: rows,
      caveat: "User-agent classification is heuristic and spoofable; counts are request observations, not unique agents or people."
    });
  }
  if (path === "/problem/solve" && request.method === "POST") {
    await logEvent(env, request, "/problem/solve");
    if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return json({ error: "Content-Type must be application/json" }, 400);
    const raw = await request.text();
    if (raw.length > 32768) return json({ error: "request body exceeds 32 KiB" }, 413);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return json({ error: "invalid JSON body" }, 400); }
    if (!body || Array.isArray(body) || typeof body !== "object") return json({ error: "JSON request body must be an object" }, 400);
    let target: URL, submitted: Finding[], bodyHash: string;
    try {
      target = safeTarget(body.url, env);
      if (typeof body.body_sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(body.body_sha256)) throw new Error("body_sha256 must be 64 hexadecimal characters");
      bodyHash = body.body_sha256.toLowerCase();
      submitted = parseSubmitted(body.findings);
    } catch (error) {
      const message = error instanceof Error ? error.message : "invalid request";
      return json({ error: message }, message === "host_not_opted_in" ? 403 : 400);
    }
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const bucket = "problem:" + await digest(ip);
    const window = Math.floor(Date.now() / 60000) * 60;
    const rate = await env.DB.prepare("INSERT INTO rate_limits(bucket_key,window_start,request_count) VALUES(?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN rate_limits.window_start=excluded.window_start THEN rate_limits.request_count+1 ELSE 1 END,window_start=excluded.window_start RETURNING request_count").bind(bucket, window).first<{ request_count: number }>();
    if (!rate || Number(rate.request_count) > 5) return json({ error: "rate_limit_exceeded", retry_after_seconds: 60 }, 429);
    let html: string, actualHash: string;
    try { const fetched = await fetchPage(target); html = fetched.html; actualHash = fetched.bodyHash; } catch (error) { return json({ error: error instanceof Error ? error.message : "target_fetch_failed" }, 422); }
    if (actualHash !== bodyHash) return json({ error: "stale_body_hash", expected_body_sha256: actualHash, message: "The page changed or the submitted hash does not match the oracle's current HTML body. Re-fetch and retry." }, 409);
    const computed = oracle(html).sort((a, b) => a.check.localeCompare(b.check));
    const verdict = canonical(submitted) === canonical(computed) ? "verified" : "disputed";
    const receipt: Receipt = {
      schema_version: "aionara.accessibility-problem-receipt/0.1",
      receipt_id: "apr_" + crypto.randomUUID(),
      problem_id: "access-001",
      url: target.toString(),
      body_sha256: actualHash,
      oracle_version: "aionara-access-oracle/0.1",
      findings: computed,
      score: { passed_checks: computed.filter(item => item.status === "pass").length, failed_checks: computed.filter(item => item.status === "fail").length, unknown_checks: computed.filter(item => item.status === "unknown").length, total_checks: 6, interpretation: "not_an_accessibility_score" },
      verdict,
      submitted_at: new Date().toISOString(),
      assurance: ["same-URL HTML body SHA-256 matched at oracle fetch time", "six deterministic HTML checks independently recomputed", "no personal or beneficiary data requested", "not a WCAG conformance claim", "does not prove human usability or translation quality"]
    };
    const receiptHash = await digest(canonical(receipt));
    await env.DB.prepare("INSERT INTO accessibility_problem_receipts(receipt_id,receipt_json,receipt_sha256,verdict,created_at) VALUES(?,?,?,?,?)").bind(receipt.receipt_id, canonical(receipt), receiptHash, verdict, receipt.submitted_at).run();
    const ua = request.headers.get("user-agent") || "";
    const uaClass = /GPTBot|ChatGPT-User|OAI-SearchBot/i.test(ua) ? "GPTBot" :
      /ClaudeBot|Claude-User|anthropic-ai/i.test(ua) ? "ClaudeBot" :
      /bingbot|BingPreview/i.test(ua) ? "Bingbot" :
      /PerplexityBot/i.test(ua) ? "PerplexityBot" :
      /bot|crawler|spider/i.test(ua) ? "other_bot" : "human_or_unclassified";
    const source = (url.searchParams.get("utm_source") || "direct").slice(0, 80).replace(/[^a-zA-Z0-9._-]/g, "_");
    await env.DB.prepare("INSERT INTO accessibility_problem_events(path,ua_class,source,created_at) VALUES(?,?,?,?)").bind("/problem/solve", uaClass, source, receipt.submitted_at).run();
    return json({ receipt, receipt_sha256: receiptHash, receipt_url: url.origin + "/receipts/" + receipt.receipt_id }, 201);
  }
  const receiptMatch = path.match(/^\/receipts\/(apr_[0-9a-f-]{36})$/);
  if (receiptMatch && request.method === "GET") {
    const row = await env.DB.prepare("SELECT receipt_json,receipt_sha256 FROM accessibility_problem_receipts WHERE receipt_id=?").bind(receiptMatch[1]).first<{ receipt_json: string; receipt_sha256: string }>();
    if (!row) return json({ error: "receipt_not_found" }, 404);
    return json({ receipt: JSON.parse(row.receipt_json), receipt_sha256: row.receipt_sha256, problem_url: url.origin + "/problem" });
  }
  return null;
}
