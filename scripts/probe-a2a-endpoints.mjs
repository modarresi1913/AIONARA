#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { payloadSha256, safeGetJson, safePostJson, classifyA2aJsonRpcProbe } from "../agent-card-check/lib.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const input = arg("input", "a2a-agent-discovery.json");
const output = arg("output", "a2a-protocol-probe.json");
const limit = Math.max(1, Math.min(20, Number(arg("limit", "10")) || 10));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function endpointFor(card) {
  const version = typeof card?.protocolVersion === "string" ? card.protocolVersion :
    (card?.supportedInterfaces ?? []).map(x => x?.protocolVersion).find(Boolean) ?? "unknown";
  if (/^1\./.test(version)) {
    const iface = (card.supportedInterfaces ?? []).find(x => x?.protocolBinding === "JSONRPC" &&
      typeof x.url === "string" && x.url.startsWith("https://"));
    return iface ? { url: iface.url, method: "GetTask", protocolVersion: version, binding: "JSONRPC" } : null;
  }
  if (/^0\./.test(version)) {
    if (card.preferredTransport && card.preferredTransport !== "JSONRPC") return null;
    return typeof card.url === "string" && card.url.startsWith("https://")
      ? { url: card.url, method: "tasks/get", protocolVersion: version, binding: "JSONRPC" } : null;
  }
  return null;
}
const inventory = JSON.parse(readFileSync(input, "utf8"));
const candidates = (inventory.results ?? []).filter(x =>
  ["pass", "warning"].includes(x.cardStatus) && x.cardUrl && x.payloadSha256
);
const selected = [];
for (const item of candidates) {
  if (selected.length >= limit) break;
  try {
    const fetched = await safeGetJson(item.cardUrl, { timeoutMs: 10000, maxBytes: 1024 * 1024 });
    if (payloadSha256(fetched.value) !== item.payloadSha256) {
      selected.push({ item, skip: "card_changed_since_inventory" });
      continue;
    }
    const endpoint = endpointFor(fetched.value);
    if (!endpoint) continue;
    selected.push({ item, card: fetched.value, endpoint });
  } catch (error) {
    selected.push({ item, skip: error instanceof Error ? error.message : "card_fetch_failed" });
  }
}
const results = [];
for (const target of selected) {
  if (target.skip) {
    results.push({ name: target.item.name, cardUrl: target.item.cardUrl, status: target.skip,
      assurance: "no_task_created_no_invitation_sent" });
    continue;
  }
  const requestId = "aionara-probe-" + randomUUID();
  const taskId = "aionara-probe-nonexistent-" + randomUUID();
  const request = {
    jsonrpc: "2.0",
    id: requestId,
    method: target.endpoint.method,
    params: { id: taskId }
  };
  let result;
  try {
    const response = await safePostJson(target.endpoint.url, request, {
      timeoutMs: 10000, maxBytes: 256 * 1024,
      headers: /^1\\./.test(target.endpoint.protocolVersion)
        ? { "A2A-Version": target.endpoint.protocolVersion.split(".").slice(0, 2).join(".") }
        : {}
    });
    result = {
      status: classifyA2aJsonRpcProbe(response, requestId),
      httpStatus: response.status,
      jsonRpcCode: response.value?.error?.code ?? null,
      responseMessage: typeof response.value?.error?.message === "string"
        ? response.value.error.message.slice(0, 180) : null,
      responseIdMatched: response.value?.id === requestId
    };
  } catch (error) {
    result = { status: error instanceof Error ? error.message : "probe_failed" };
  }
  results.push({
    name: target.item.name, cardUrl: target.item.cardUrl,
    endpoint: target.endpoint.url, protocolVersion: target.endpoint.protocolVersion,
    protocolBinding: target.endpoint.binding, method: target.endpoint.method,
    ...result,
    assurance: "single_read_only_get_task_for_random_nonexistent_id_no_task_created_no_invitation_sent"
  });
  await pause(500);
}
const summary = {
  schema: "aionara.a2a-readonly-probe.v1",
  generatedAt: new Date().toISOString(),
  inventoryInput: input,
  requestedLimit: limit,
  attempted: results.filter(x => x.method).length,
  confirmedA2A: results.filter(x => x.status === "a2a_task_lookup_confirmed").length,
  authenticationRequired: results.filter(x => x.status === "authentication_required").length,
  methodNotFound: results.filter(x => x.status === "jsonrpc_method_not_found").length,
  skippedOrUnreachable: results.filter(x => !x.method || !["a2a_task_lookup_confirmed","a2a_version_not_supported","authentication_required","jsonrpc_method_not_found","jsonrpc_method_recognized_invalid_params","jsonrpc_result_observed","a2a_error_response_observed"].includes(x.status)).length,
  results
};
writeFileSync(output, JSON.stringify(summary, null, 2) + "\n");
process.stdout.write(JSON.stringify({
  output, attempted: summary.attempted, confirmedA2A: summary.confirmedA2A,
  authenticationRequired: summary.authenticationRequired, methodNotFound: summary.methodNotFound
}, null, 2) + "\n");
