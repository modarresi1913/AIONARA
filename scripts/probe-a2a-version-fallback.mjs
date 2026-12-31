#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { safeGetJson, safePostJson, payloadSha256 } from "../agent-card-check/lib.mjs";
import { classifyDifferential, classifyProbeResponse } from "./a2a-version-fallback-lib.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const input = arg("input", "a2a-agent-discovery.json");
const output = arg("output", "a2a-version-fallback-report.json");
const limit = Math.max(1, Math.min(2, Number(arg("limit", "2")) || 2));
const inventory = JSON.parse(readFileSync(input, "utf8"));
const candidates = (inventory.results ?? []).filter(x =>
  ["pass", "warning"].includes(x.cardStatus) && x.cardUrl && x.payloadSha256
);
const hash = value => createHash("sha256").update(value).digest("hex");

async function probe(url, taskId, sendVersion) {
  const requestId = "aionara-version-probe-" + randomUUID();
  const request = { jsonrpc: "2.0", id: requestId, method: "GetTask", params: { id: taskId } };
  const headers = sendVersion ? { "A2A-Version": "1.0" } : {};
  try {
    const response = await safePostJson(url, request, {
      timeoutMs: 10000, maxBytes: 64 * 1024, headers
    });
    return {
      request, requestHeaders: headers, httpStatus: response.status,
      classification: classifyProbeResponse(response, requestId),
      jsonRpcCode: response.value?.error?.code ?? null,
      responseBody: response.body.slice(0, 12000),
      responseSha256: hash(response.body)
    };
  } catch (error) {
    return {
      request, requestHeaders: headers, classification: "transport_or_probe_error",
      error: error instanceof Error ? error.message : "unknown_error"
    };
  }
}

const results = [];
for (const item of candidates) {
  if (results.filter(x => x.withoutHeader).length >= limit) break;
  try {
    const { value: card } = await safeGetJson(item.cardUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024 });
    if (payloadSha256(card) !== item.payloadSha256) {
      results.push({ name: item.name, cardUrl: item.cardUrl, status: "card_changed_since_inventory" });
      continue;
    }
    const interfaces = Array.isArray(card.supportedInterfaces) ? card.supportedInterfaces : [];
    const v1 = interfaces.find(x => x?.protocolBinding === "JSONRPC" &&
      x?.protocolVersion === "1.0" && typeof x.url === "string" && x.url.startsWith("https://"));
    if (!v1) continue;
    const legacyAdvertised = interfaces.some(x => x?.protocolBinding === "JSONRPC" &&
      x?.protocolVersion === "0.3" && x.url === v1.url);
    const taskId = "aionara-nonexistent-" + randomUUID();
    const withoutHeader = await probe(v1.url, taskId, false);
    await new Promise(resolve => setTimeout(resolve, 350));
    const withV1Header = await probe(v1.url, taskId, true);
    results.push({
      name: item.name, cardUrl: item.cardUrl, endpoint: v1.url,
      advertisedVersion: v1.protocolVersion, legacyInterfaceAdvertised: legacyAdvertised,
      taskId, withoutHeader, withV1Header,
      differential: classifyDifferential(withoutHeader, withV1Header, legacyAdvertised),
      assurance: {
        taskCreated: false, sessionCreated: false, credentialsSent: false,
        operation: "GetTask only with a random nonexistent task ID",
        limits: "Method-level evidence only; not full conformance, identity, autonomy, or task execution."
      }
    });
    await new Promise(resolve => setTimeout(resolve, 500));
  } catch (error) {
    results.push({ name: item.name, cardUrl: item.cardUrl, status: error instanceof Error ? error.message : "card_fetch_failed" });
  }
}
const report = {
  schema: "aionara.a2a-version-fallback.v1", generatedAt: new Date().toISOString(),
  inventoryInput: input, requestedLimit: limit,
  attempted: results.filter(x => x.withoutHeader && x.withV1Header).length, results
};
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
process.stdout.write(JSON.stringify({
  output, attempted: report.attempted,
  classifications: results.map(x => ({ name: x.name, differential: x.differential ?? x.status }))
}, null, 2) + "\n");
