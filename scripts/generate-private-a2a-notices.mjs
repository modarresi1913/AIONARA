#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
function readJson(path, schema) {
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (value.schema !== schema) throw new Error(path + " has an unexpected schema");
  return value;
}
const discoveryPath = arg("discovery", "a2a-agent-discovery.json");
const probePath = arg("probe", "a2a-protocol-probe.json");
const outputDir = arg("out", "private-notices");
const discovery = readJson(discoveryPath, "aionara.external-agent-discovery.v1");
const probe = readJson(probePath, "aionara.a2a-readonly-probe.v1");
const hash = value => createHash("sha256").update(value).digest("hex");
const slug = value => String(value).toLowerCase().normalize("NFKD")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "agent";
const esc = value => String(value ?? "not provided").replace(/[\\r\\n]+/g, " ").trim();
const notices = [];

function addNotice(kind, item, evidence, recommendation, caveat) {
  const findingId = "AIC-" + hash(kind + "|" + item.cardUrl + "|" + JSON.stringify(evidence)).slice(0, 12).toUpperCase();
  notices.push({
    findingId, kind, name: item.name, provider: item.provider ?? null,
    cardUrl: item.cardUrl, observedAt: item.observedAt,
    evidence, recommendation, caveat
  });
}

for (const item of discovery.results ?? []) {
  if (!["error", "warning"].includes(item.cardStatus)) continue;
  const findings = (item.findings ?? []).map(f => ({ code: f.code, severity: f.severity, field: f.field ?? null }));
  const codes = [...new Set(findings.map(f => f.code))];
  const recommendation = codes.includes("security_scheme_variant_invalid")
    ? "Review each advertised protocol version and express its security scheme using the version-specific A2A schema. Do not reuse the legacy OpenAPI-style shape for a v1 card."
    : codes.includes("interface_protocol_version_missing")
      ? "Declare an explicit protocolVersion for each supported interface and ensure it matches the actual endpoint implementation."
      : "Review the listed Agent Card validation findings against the relevant A2A version schema.";
  addNotice("agent_card_" + item.cardStatus, {
    name: item.name, provider: item.provider, cardUrl: item.cardUrl,
    observedAt: discovery.generatedAt
  }, {
    cardStatus: item.cardStatus, protocolVersion: item.protocolVersion ?? null,
    declaredA2AEndpoints: item.declaredA2AEndpoints ?? [], findings
  }, recommendation,
  "This is a static Agent Card conformance observation. It does not establish endpoint behavior, exploitability, or a security vulnerability.");
}

for (const item of probe.results ?? []) {
  if (item.status !== "jsonrpc_method_not_found") continue;
  addNotice("method_not_found", {
    name: item.name, cardUrl: item.cardUrl, observedAt: probe.generatedAt
  }, {
    endpoint: item.endpoint, protocolVersion: item.protocolVersion,
    method: item.method, httpStatus: item.httpStatus ?? null,
    jsonRpcCode: item.jsonRpcCode ?? null,
    responseMessage: item.responseMessage ?? null,
    responseIdMatched: item.responseIdMatched === true
  }, "Confirm which A2A methods the endpoint intends to support and document that method set in the Agent Card or service documentation. If GetTask/tasks/get is intentionally unsupported, no change may be necessary for message-only use.",
  "A method-not-found response for GetTask/tasks/get does not prove that the server is not A2A-conformant and does not establish whether SendMessage/message/send works.");
}

notices.sort((a, b) => a.findingId.localeCompare(b.findingId));
mkdirSync(join(outputDir, "findings"), { recursive: true });
const index = {
  schema: "aionara.private-a2a-notice-index.v1",
  generatedAt: new Date().toISOString(),
  sourceArtifacts: { discovery: discoveryPath, probe: probePath },
  counts: {
    total: notices.length,
    cardErrors: notices.filter(x => x.kind === "agent_card_error").length,
    cardWarnings: notices.filter(x => x.kind === "agent_card_warning").length,
    methodNotFound: notices.filter(x => x.kind === "method_not_found").length
  },
  delivery: "draft_only_no_messages_sent",
  findings: notices.map(x => ({
    findingId: x.findingId, kind: x.kind, name: x.name, cardUrl: x.cardUrl,
    file: "findings/" + x.findingId.toLowerCase() + ".md"
  }))
};
for (const item of notices) {
  const body = `# Private A2A interoperability notice — ${item.findingId}

**Recipient:** ${esc(item.name)}  
**Provider:** ${esc(item.provider)}  
**Agent Card:** ${esc(item.cardUrl)}  
**Observation time (UTC):** ${esc(item.observedAt)}  
**Finding type:** ${esc(item.kind)}

## Evidence

\`\`\`json
${JSON.stringify(item.evidence, null, 2)}
\`\`\`

## Suggested next step

${item.recommendation}

## Assurance limits

${item.caveat}

This notice was generated from bounded public-metadata and read-only protocol artifacts. It has not been sent. Review the current endpoint and the relevant protocol version before contacting the maintainer. Remove any sensitive or unnecessary detail before delivery.
`;
  writeFileSync(join(outputDir, "findings", item.findingId.toLowerCase() + ".md"), body, { mode: 0o600 });
}
writeFileSync(join(outputDir, "review-queue.json"), JSON.stringify(index, null, 2) + "\n", { mode: 0o600 });
writeFileSync(join(outputDir, "README.md"), `# Private A2A notice review queue

Generated from:
- ${discoveryPath}
- ${probePath}

Total draft notices: ${notices.length}

| Type | Count |
|---|---:|
| Agent Card errors | ${index.counts.cardErrors} |
| Agent Card warnings | ${index.counts.cardWarnings} |
| GetTask/tasks/get method-not-found | ${index.counts.methodNotFound} |

These are private drafts for human review only. The script sends no email, HTTP request, A2A message, invitation, or task. Do not commit this directory or publish its named findings.
\n`);
process.stdout.write(JSON.stringify(index.counts, null, 2) + "\n");
