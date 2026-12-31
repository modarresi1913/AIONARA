#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { safeGetJson, safePostJson, payloadSha256 } from "../agent-card-check/lib.mjs";
import { classifyMatrix, classifyProbeResponse } from "./a2a-version-fallback-lib.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const input = arg("input", "a2a-agent-discovery.json");
const output = arg("output", "a2a-version-fallback-report.json");
const limit = Math.max(1, Math.min(2, Number(arg("limit", "2")) || 2));
const directCards = [arg("card"), arg("card2")].filter(Boolean).slice(0, limit);
let inventory;
if (directCards.length) {
  const results = [];
  for (const cardUrl of directCards) {
    const { value: card } = await safeGetJson(cardUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024 });
    results.push({
      name: typeof card.name === "string" ? card.name : cardUrl,
      cardStatus: "pass",
      cardUrl,
      payloadSha256: payloadSha256(card)
    });
  }
  inventory = { results };
} else {
  inventory = JSON.parse(readFileSync(input, "utf8"));
}
const candidates = (inventory.results ?? []).filter(x =>
  ["pass", "warning"].includes(x.cardStatus) && x.cardUrl && x.payloadSha256
);
const hash = value => createHash("sha256").update(value).digest("hex");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const cells = [
  { key: "A", method: "tasks/get", versionHeader: null },
  { key: "B", method: "GetTask", versionHeader: null },
  { key: "C", method: "tasks/get", versionHeader: "1.0" },
  { key: "D", method: "GetTask", versionHeader: "1.0" }
];

async function probe(url, taskId, cell) {
  const requestId = "aionara-version-probe-" + randomUUID();
  const request = { jsonrpc: "2.0", id: requestId, method: cell.method, params: { id: taskId } };
  const headers = cell.versionHeader ? { "A2A-Version": cell.versionHeader } : {};
  try {
    const response = await safePostJson(url, request, {
      timeoutMs: 10000, maxBytes: 64 * 1024, headers
    });
    return {
      cell: cell.key, request, requestHeaders: headers, httpStatus: response.status,
      classification: classifyProbeResponse(response, requestId),
      responseIdMatches: response.value?.id === requestId,
      jsonRpcCode: response.value?.error?.code ?? null,
      responseBody: response.body.slice(0, 12000),
      responseSha256: hash(response.body)
    };
  } catch (error) {
    return {
      cell: cell.key, request, requestHeaders: headers,
      classification: "transport_or_probe_error",
      responseIdMatches: false,
      error: error instanceof Error ? error.message : "unknown_error"
    };
  }
}

async function probeInterface(item, iface) {
  const { value: beforeCard } = await safeGetJson(item.cardUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024 });
  const beforeHash = payloadSha256(beforeCard);
  if (beforeHash !== item.payloadSha256) {
    return { interface: iface, status: "card_changed_before_matrix", cardHashBefore: beforeHash };
  }

  const taskId = "aionara-nonexistent-" + randomUUID();
  const matrix = {};
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index];
    matrix[cell.key] = await probe(iface.url, taskId, cell);
    if (index < cells.length - 1) await delay(350);
  }

  const { value: afterCard } = await safeGetJson(item.cardUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024 });
  const afterHash = payloadSha256(afterCard);
  const stableCard = beforeHash === afterHash;
  const interpretation = stableCard ? classifyMatrix(matrix) : {
    classification: "inconclusive_card_changed_during_matrix",
    interpretation: "The Agent Card hash changed during the four-cell probe; discard this matrix."
  };

  return {
    interface: {
      url: iface.url,
      protocolVersion: iface.protocolVersion,
      transport: iface.transport ?? iface.protocolBinding
    },
    taskId,
    cardHashBefore: beforeHash,
    cardHashAfter: afterHash,
    cardStable: stableCard,
    cells: matrix,
    differential: interpretation.classification,
    interpretation: interpretation.interpretation,
    assurance: {
      taskCreated: false, sessionCreated: false, credentialsSent: false,
      sameTaskIdAcrossCells: true, uniqueJsonRpcIdPerCell: true,
      operation: "GetTask/tasks/get only with a random nonexistent task ID",
      limits: "Method-level evidence only; not full A2A conformance, identity, autonomy, or task execution."
    }
  };
}

const results = [];
let attemptedProviders = 0;
for (const item of candidates) {
  if (attemptedProviders >= limit) break;
  try {
    const { value: card } = await safeGetJson(item.cardUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024 });
    if (payloadSha256(card) !== item.payloadSha256) {
      results.push({ name: item.name, cardUrl: item.cardUrl, status: "card_changed_since_inventory" });
      continue;
    }
    const interfaces = Array.isArray(card.supportedInterfaces) ? card.supportedInterfaces.filter(iface =>
      iface?.protocolBinding === "JSONRPC" &&
      typeof iface.protocolVersion === "string" &&
      typeof iface.url === "string" && iface.url.startsWith("https://")
    ) : [];
    // One interface per independently operated Agent Card. Prefer v1.0 so
    // different versions advertised by the same provider cannot consume the
    // provider budget or masquerade as independent implementations.
    const iface = interfaces.find(candidate => candidate.protocolVersion === "1.0") ?? interfaces[0];
    if (!iface) {
      results.push({
        name: item.name, cardUrl: item.cardUrl,
        status: "no_public_https_jsonrpc_interface"
      });
      continue;
    }
    attemptedProviders += 1;
    results.push({
      name: item.name, cardUrl: item.cardUrl,
      ...await probeInterface(item, iface)
    });
    await delay(500);
  } catch (error) {
    results.push({ name: item.name, cardUrl: item.cardUrl,
      status: error instanceof Error ? error.message : "card_fetch_failed" });
  }
}
const report = {
  schema: "aionara.a2a-version-fallback-factorial.v2",
  generatedAt: new Date().toISOString(),
  inventoryInput: directCards.length ? "direct-card-arguments" : input,
  requestedProviderLimit: limit,
  attemptedProviders,
  maxProtocolPosts: limit * 4,
  matrix: {
    A: { versionHeader: "absent", method: "tasks/get" },
    B: { versionHeader: "absent", method: "GetTask" },
    C: { versionHeader: "1.0", method: "tasks/get" },
    D: { versionHeader: "1.0", method: "GetTask" }
  },
  results
};
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
process.stdout.write(JSON.stringify({
  output, attemptedProviders,
  classifications: results.map(x => ({
    name: x.name, interface: x.interface, differential: x.differential ?? x.status
  }))
}, null, 2) + "\n");
