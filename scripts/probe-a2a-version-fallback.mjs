#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { safeGetJson, safePostJson, payloadSha256 } from "../agent-card-check/lib.mjs";
import { classifyDifferential, classifyProbeResponse } from "./a2a-version-fallback-lib.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const input = arg("input", "a2a-agent-discovery.json");
const output = arg("output", "a2a-version-fallback-report.json");
const limit = Math.max(1, Math.min(5, Number(arg("limit", "2")) || 2));
const inventory = JSON.parse(readFileSync(input, "utf8"));
const candidates = (inventory.results ?? []).filter(item =>
  ["pass", "warning"].includes(item.cardStatus) &&
  typeof item.cardUrl === "string" &&
  typeof item.payloadSha256 === "string"
);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function request(endpoint, taskId, sendVersion) {
  const requestId = "aionara-version-probe-" + randomUUID();
  const payload = {
    jsonrpc: "2.0",
    id: requestId,
    method: "GetTask",
    params: { id: taskId }
  };
  const headers = sendVersion ? { "A2A-Version": "1.0" } : {};
  try {
    const response = await safePostJson(endpoint, payload, {
      timeoutMs: 10000,
      maxBytes: 64 * 1024,
      headers
    });
    return {
      request: payload,
      requestHeaders: headers,
      httpStatus: response.status,
      classification: classifyProbeResponse(response, requestId),
      jsonRpcCode: response.value?.error?.code ?? null,
      responseBody: response.body.slice(0, 12000),
      responseSha256: sha256(response.body)
    };
  } catch (error) {
    return {
      request: payload,
      requestHeaders: headers,
      classification: "transport_or_probe_error",
      error: error instanceof Error ? error.message : "unknown_error"
    };
  }
}

const results = [];
for (const item of candidates) {
  if (results.length >= limit) break;
  try {
    const fetched = await safeGetJson(item.cardUrl, {
      timeoutMs: 10000,
      maxBytes: 1024 * 1024
    });
    if (payloadSha256(fetched.value) !== item.payloadSha256) {
      results.push({
        name: item.name,
        cardUrl: item.cardUrl,
        status: "card_changed_since_inventory",
        assurance: "no_protocol_request_sent"
      });
      continue;
    }

    const interfaces = Array.isArray(fetched.value.supportedInterfaces)
      ? fetched.value.supportedInterfaces
      : [];
    const v1 = interfaces.find(entry =>
      entry?.protocolBinding === "JSONRPC" &&
      entry?.protocolVersion === "1.0" &&
      typeof entry.url === "string" &&
      entry.url.startsWith("https://")
    );
    if (!v1) continue;

    const legacyInterfaceAdvertised = interfaces.some(entry =>
      entry?.protocolBinding === "JSONRPC" &&
      entry?.protocolVersion === "0.3" &&
      entry.url === v1.url
    );
    const taskId = "aionara-nonexistent-" + randomUUID();

    const withoutHeader = await request(v1.url, taskId, false);
    await new Promise(resolve => setTimeout(resolve, 350));
    const withV1Header = await request(v1.url, taskId, true);

    results.push({
      name: item.name,
      cardUrl: item.cardUrl,
      endpoint: v1.url,
      advertisedVersion: v1.protocolVersion,
      legacyInterfaceAdvertised,
      taskId,
      withoutHeader,
      withV1Header,
      differential: classifyDifferential(
        withoutHeader, withV1Header, legacyInterfaceAdvertised
      ),
      assurance: {
        taskCreated: false,
        sessionCreated: false,
        credentialsSent: false,
        operation: "GetTask only, using a random nonexistent task ID",
        limitations: [
          "A TaskNotFound response confirms method-level behavior only.",
          "This does not establish full A2A conformance, agent identity, autonomy, or task execution.",
          "An undeclared legacy fallback may indicate undocumented server behavior or an inaccurate Agent Card."
        ]
      }
    });
    await new Promise(resolve => setTimeout(resolve, 500));
  } catch (error) {
    results.push({
      name: item.name,
      cardUrl: item.cardUrl,
      status: error instanceof Error ? error.message : "card_fetch_failed",
      assurance: "no_protocol_request_sent"
    });
  }
}

const report = {
  schema: "aionara.a2a-version-fallback.v1",
  generatedAt: new Date().toISOString(),
  inventoryInput: input,
  requestedLimit: limit,
  attempted: results.filter(item => item.withoutHeader && item.withV1Header).length,
  results
};
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
process.stdout.write(JSON.stringify({
  output,
  attempted: report.attempted,
  classifications: results.map(item => ({
    name: item.name,
    differential: item.differential ?? item.status
  }))
}, null, 2) + "\n");
