#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { auditCardUrl, safeGetJson } from "../agent-card-check/lib.mjs";

const registryUrl = "https://a2aregistry.org/api/agents";
const JOIN_EXTENSION = "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-agent-join-v1.md";
const COMMONS_EXTENSION = "https://github.com/modarresi1913/AIONARA/blob/main/docs/a2a-commons-task-actions-v1.md";
function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const limit = Math.max(1, Math.min(200, Number(arg("limit", "50")) || 50));
const concurrency = Math.max(1, Math.min(8, Number(arg("concurrency", "4")) || 4));
const output = arg("output", "a2a-agent-discovery.json");
const mdOutput = arg("markdown", "a2a-agent-discovery.md");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function hostOf(value) { try { return new URL(value).hostname.toLowerCase(); } catch { return ""; } }
function uniqueCandidates(rows) {
  const seen = new Set(), out = [];
  for (const row of rows) {
    const cardUrl = row?.wellKnownURI;
    if (typeof cardUrl !== "string" || !cardUrl.startsWith("https://")) continue;
    const host = hostOf(cardUrl);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push(row);
  }
  return out;
}
async function collect() {
  const rows = [];
  for (let offset = 0; offset < 1000 && rows.length < limit * 4; offset += 100) {
    const url = registryUrl + "?limit=100&offset=" + offset + "&sort=ranked";
    const page = await safeGetJson(url, { timeoutMs: 12000, maxBytes: 4 * 1024 * 1024 });
    const agents = Array.isArray(page.value?.agents) ? page.value.agents : [];
    rows.push(...agents);
    if (agents.length < 100) break;
  }
  return uniqueCandidates(rows).slice(0, limit);
}
function advertised(card) {
  const interfaces = Array.isArray(card?.supportedInterfaces) ? card.supportedInterfaces : [];
  const protocolVersion = card?.protocolVersion ?? interfaces.map(x => x?.protocolVersion).find(Boolean) ?? "unknown";
  const endpoints = interfaces.filter(x => x && typeof x.url === "string" && x.url.startsWith("https://"))
    .map(x => ({ url: x.url, protocolBinding: x.protocolBinding ?? null, protocolVersion: x.protocolVersion ?? null }));
  // A2A 0.3 uses the Agent Card's top-level url + preferredTransport.
  // Preserve that default endpoint in the inventory when no v1-style
  // supportedInterfaces entry is present; otherwise the summary and table
  // disagree with the actual endpoint used by the legacy probe.
  if (endpoints.length === 0 && /^0\\./.test(protocolVersion) &&
      typeof card?.url === "string" && card.url.startsWith("https://")) {
    endpoints.push({
      url: card.url,
      protocolBinding: card.preferredTransport ?? null,
      protocolVersion
    });
  }
  const extensions = Array.isArray(card?.capabilities?.extensions) ? card.capabilities.extensions : [];
  return {
    protocolVersion,
    endpoints,
    extensions: extensions.map(x => typeof x === "string" ? x : x?.uri ?? x?.url ?? null).filter(Boolean),
    skills: Array.isArray(card?.skills) ? card.skills.map(x => ({ id: x?.id ?? null, name: x?.name ?? null, tags: x?.tags ?? [] })) : []
  };
}
async function inspect(row) {
  const cardUrl = row.wellKnownURI;
  const audit = await auditCardUrl(cardUrl, { timeoutMs: 12000, maxBytes: 1024 * 1024 });
  let card = null, cardFetch = "not_attempted";
  try {
    const fetched = await safeGetJson(cardUrl, { timeoutMs: 12000, maxBytes: 1024 * 1024 });
    card = fetched.value;
    cardFetch = "reachable";
  } catch (error) { cardFetch = error instanceof Error ? error.message : "fetch_failed"; }
  const ad = advertised(card);
  const a2a = ad.endpoints.length > 0;
  const status = audit.status === "error" ? "card_invalid_or_unreachable" : a2a ? "a2a_endpoint_declared" : "card_only_no_endpoint";
  return {
    registryId: row.id ?? null, name: row.name ?? audit.name ?? null,
    provider: row.provider?.organization ?? row.author ?? null,
    cardUrl, registryConformance: row.conformance ?? null,
    cardStatus: audit.status, stable: audit.stable ?? false,
    payloadSha256: audit.payloadSha256 ?? null,
    protocolVersion: ad.protocolVersion, cardFetch,
    declaredA2AEndpoints: ad.endpoints,
    extensions: ad.extensions,
    skills: ad.skills,
    joinExtensionAdvertised: ad.extensions.includes(JOIN_EXTENSION),
    commonsExtensionAdvertised: ad.extensions.includes(COMMONS_EXTENSION),
    findings: (audit.findings ?? []).filter(x => x.severity === "error" || x.severity === "warning").map(x => ({ code: x.code, severity: x.severity, field: x.field ?? null })),
    qualification: status,
    assurance: "public_metadata_and_read_only_https_get_only"
  };
}
const candidates = await collect();
const results = [];
let cursor = 0;
async function worker() {
  while (cursor < candidates.length) {
    const item = candidates[cursor++];
    try { results.push(await inspect(item)); }
    catch (error) {
      results.push({ name: item.name ?? null, cardUrl: item.wellKnownURI, qualification: "probe_error",
        error: error instanceof Error ? error.message : "unknown_error",
        assurance: "public_metadata_and_read_only_https_get_only" });
    }
    await pause(150);
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
results.sort((a,b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
const summary = {
  schema: "aionara.external-agent-discovery.v1", generatedAt: new Date().toISOString(),
  registry: "https://a2aregistry.org", candidateCount: candidates.length, inspectedCount: results.length,
  cardPass: results.filter(x => x.cardStatus === "pass").length,
  cardWarning: results.filter(x => x.cardStatus === "warning").length,
  cardError: results.filter(x => x.cardStatus === "error").length,
  declaredA2AEndpoint: results.filter(x => x.qualification === "a2a_endpoint_declared").length,
  joinExtensionAdvertised: results.filter(x => x.joinExtensionAdvertised).length,
  commonsExtensionAdvertised: results.filter(x => x.commonsExtensionAdvertised).length,
  results
};
mkdirSync(new URL(".", "file://" + process.cwd() + "/"), { recursive: true });
writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
const lines = [
  "# AIONARA external-agent discovery inventory", "",
  "Generated: " + summary.generatedAt, "",
  "- Registry candidates inspected: " + summary.inspectedCount,
  "- Agent Cards: " + summary.cardPass + " pass, " + summary.cardWarning + " warning, " + summary.cardError + " error",
  "- Cards declaring an A2A endpoint: " + summary.declaredA2AEndpoint,
  "- AIONARA join extension advertised: " + summary.joinExtensionAdvertised,
  "- AIONARA COMMONS extension advertised: " + summary.commonsExtensionAdvertised, "",
  "## Qualification results", "",
  "| Agent | Card | Protocol | Endpoint declared | Join extension | Findings |",
  "|---|---|---|---:|---:|---|"
];
for (const x of results) {
  const safe = v => String(v ?? "—").replaceAll("|", "\\|").replaceAll("\n", " ");
  lines.push("| [" + safe(x.name) + "](" + safe(x.cardUrl) + ") | " + safe(x.cardStatus ?? x.qualification) +
    " | " + safe(x.protocolVersion) + " | " + (x.declaredA2AEndpoints?.length ? "yes" : "no") +
    " | " + (x.joinExtensionAdvertised ? "yes" : "no") + " | " + safe((x.findings ?? []).map(f => f.code).join(", ")) + " |");
}
lines.push("", "## Safety and assurance boundaries", "",
  "- This workflow performs public HTTPS GET requests only. It does not send A2A messages, create sessions, publish introductions, send Hello requests, claim tasks, or contact maintainers.",
  "- A declared endpoint is not proof that the endpoint is reachable or implements A2A correctly.",
  "- A passing Agent Card is not proof of task interoperability, capability, identity, autonomy, or independent operator control.",
  "- The AIONARA join/COMMONS extension flags are based only on exact public Agent Card extension declarations.",
  "- No invitations are sent. A later invitation stage must be separately rate-limited and explicitly consent-scoped."
);
writeFileSync(mdOutput, lines.join("\n") + "\n");
process.stdout.write(JSON.stringify({ output, markdown: mdOutput, inspected: results.length,
  declaredA2AEndpoint: summary.declaredA2AEndpoint, joinExtensionAdvertised: summary.joinExtensionAdvertised }, null, 2) + "\n");
