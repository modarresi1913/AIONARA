#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { auditCardUrl, safeGetJson } from "../agent-card-check/lib.mjs";

const registryUrl = "https://a2aregistry.org/api/agents";
function option(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}
function hostOf(value) {
  try { return new URL(value).hostname.toLowerCase(); } catch { return ""; }
}
export function selectDiverseAgents(agents, limit) {
  const selected = [];
  const providers = new Set();
  const hosts = new Set();
  for (const agent of agents) {
    const cardUrl = agent.wellKnownURI;
    if (typeof cardUrl !== "string" || !cardUrl.startsWith("https://")) continue;
    const host = hostOf(cardUrl);
    const provider = String(agent.provider?.organization || agent.author || host).trim().toLowerCase();
    if (!host || providers.has(provider) || hosts.has(host)) continue;
    providers.add(provider);
    hosts.add(host);
    selected.push(agent);
    if (selected.length >= limit) break;
  }
  return selected;
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const limit = Math.max(1, Math.min(20, Number(option("limit", "20")) || 20));
const offset = Math.max(0, Number(option("offset", "0")) || 0);
const outJson = resolve(option("output", "a2a-registry-scan.json"));
const outMarkdown = resolve(option("markdown", "a2a-registry-scan.md"));

async function collectCandidates(conformance) {
  const found = [];
  for (let page = 0; page < 5; page++) {
    const url = registryUrl + "?limit=100&offset=" + (offset + page * 100) +
      "&sort=ranked&conformance=" + encodeURIComponent(conformance);
    const pageResult = await safeGetJson(url);
    const agents = Array.isArray(pageResult.value?.agents) ? pageResult.value.agents : [];
    found.push(...agents);
    if (agents.length < 100) break;
  }
  return found;
}
const nonStandard = await collectCandidates("non-standard");
let candidates = nonStandard;
let targets = selectDiverseAgents(nonStandard, limit);
if (targets.length < limit) {
  const standard = await collectCandidates("standard");
  candidates = nonStandard.concat(standard);
  targets = selectDiverseAgents(candidates, limit);
}
const reports = [];
for (const agent of targets) {
  const report = await auditCardUrl(agent.wellKnownURI);
  reports.push({
    registry: "https://a2aregistry.org",
    registryAgentId: agent.id ?? null,
    registryName: agent.name ?? null,
    registryProvider: agent.provider?.organization ?? agent.author ?? null,
    registryCardUrl: agent.wellKnownURI,
    registryConformance: agent.conformance ?? null,
    registryConformanceErrors: Array.isArray(agent.conformance_errors) ? agent.conformance_errors : [],
    report
  });
  await pause(250);
}

const summary = {
  generatedAt: new Date().toISOString(),
  registry: "https://a2aregistry.org",
  requestedLimit: limit,
  candidateCount: candidates.length,
  scannedCount: reports.length,
  pass: reports.filter(item => item.report.status === "pass").length,
  warning: reports.filter(item => item.report.status === "warning").length,
  error: reports.filter(item => item.report.status === "error").length,
  reports
};
mkdirSync(dirname(outJson), { recursive: true });
writeFileSync(outJson, JSON.stringify(summary, null, 2) + "\n");
const lines = [
  "# A2A Registry Agent Card scan",
  "",
  "Generated: " + summary.generatedAt,
  "",
  "- Registry: https://a2aregistry.org",
  "- Requested: " + limit,
  "- Scanned: " + summary.scannedCount,
  "- Pass: " + summary.pass,
  "- Warning: " + summary.warning,
  "- Error: " + summary.error,
  "",
  "This is a read-only card audit. It does not send A2A messages, create tasks, or contact maintainers.",
  "A missing iss/exp claim is not reported as an A2A defect; those are not required claims in AgentCardSignature.",
  "",
  "| Agent | Provider | Registry flag | Status | Payload SHA-256 | Findings |",
  "|---|---|---:|---:|---|---|"
];
for (const item of reports) {
  const r = item.report;
  const name = String(item.registryName || r.name || "Unknown").replaceAll("|", "\\|");
  const provider = String(item.registryProvider || "Unknown").replaceAll("|", "\\|");
  const codes = (r.findings || []).filter(f => f.severity === "error" || f.severity === "warning").map(f => f.code).join(", ") || "—";
  const registryFlag = (item.registryConformanceErrors || []).join(", ") || (item.registryConformance === true ? "standard" : "not flagged");
  lines.push("| [" + name + "](" + item.registryCardUrl + ") | " + provider + " | " + registryFlag + " | " + r.status + " | " + (r.payloadSha256 || "—") + " | " + codes + " |");
}
lines.push("", "## Evidence and limits", "",
  "- Each target card is fetched twice with cache-bypass headers.",
  "- The digest covers RFC 8785 canonical JSON after excluding the signatures array.",
  "- Different signature bytes do not count as a payload change.",
  "- ES256 is verified only when a matching JWKS key can be resolved under the configured same-origin/trusted-key policy.",
  "- A valid self-published signature does not establish legal identity or independent operation.",
  "- The registry conformance flag is a candidate-selection hint, not proof; our own report is the evidence to review.",
  "- Findings require human review before any issue is opened."
);
writeFileSync(outMarkdown, lines.join("\n") + "\n");
process.stdout.write(JSON.stringify({
  jsonReport: outJson,
  markdownReport: outMarkdown,
  scannedCount: summary.scannedCount,
  pass: summary.pass,
  warning: summary.warning,
  error: summary.error
}, null, 2) + "\n");
