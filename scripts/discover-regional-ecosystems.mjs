#!/usr/bin/env node
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import net from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = resolve(ROOT, "config/regional-agent-ecosystems.json");

// Deliberate code-reviewed probe allowlist. Config entries cannot authorize arbitrary hosts.
export const APPROVED_PROBE_HOSTS = Object.freeze([
  "ai.syln.cn",
  "api.github.com",
  "www.asgard-ai.com",
  "dir.agntcy.org",
  "docs.agntcy.org",
  "a2a.agentengineering.world",
  "mcp.agentengineering.world",
  "playmcp.kakao.com"
]);

export function classifyProbe(status, error = null) {
  if (error) return "probe_error";
  if (status >= 200 && status < 300) return "http_reachable";
  if (status === 401 || status === 403) return "http_reachable_access_restricted";
  if (status === 405) return "route_reachable_method_not_allowed";
  if (status === 404) return "route_not_found";
  return "http_unconfirmed";
}

export function isAllowedProbeUrl(rawUrl, allowedHosts) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password &&
      !net.isIP(host) && host !== "localhost" && !host.endsWith(".localhost") &&
      !host.endsWith(".local") && !host.endsWith(".internal") && allowedHosts.includes(host);
  } catch {
    return false;
  }
}

async function readBounded(response, maxBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("response_size_limit_exceeded");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function probeGet(rawUrl, allowedHosts, { timeoutMs = 8000, maxBytes = 256 * 1024 } = {}) {
  if (!isAllowedProbeUrl(rawUrl, allowedHosts)) {
    return { status: null, classification: "blocked_url", error: "url_not_in_explicit_https_allowlist" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = rawUrl;
    for (let redirects = 0; redirects <= 3; redirects++) {
      if (!isAllowedProbeUrl(current, allowedHosts)) {
        return { status: null, classification: "blocked_redirect", error: "redirect_host_not_allowlisted" };
      }
      const response = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "application/json, text/html;q=0.8, */*;q=0.1", "user-agent": "AIONARA-Regional-Discovery/1.0" }
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || redirects === 3) {
          return { status: response.status, classification: "redirect_unresolved", error: "redirect_limit_or_missing_location" };
        }
        current = new URL(location, current).toString();
        continue;
      }
      const contentType = response.headers.get("content-type") ?? "unknown";
      let bodyBytes = 0;
      try { bodyBytes = new TextEncoder().encode(await readBounded(response, maxBytes)).byteLength; }
      catch (error) {
        return { status: response.status, classification: classifyProbe(response.status, error), contentType, error: String(error) };
      }
      return { status: response.status, classification: classifyProbe(response.status), contentType, bodyBytes };
    }
    return { status: null, classification: "redirect_unresolved" };
  } catch (error) {
    const message = error?.name === "AbortError" ? "request_timeout" : String(error);
    return { status: null, classification: classifyProbe(null, message), error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function buildInventory(config, { probe = probeGet } = {}) {
  const sources = [];
  for (const source of config.sources) {
    const probes = [];
    for (const endpoint of source.endpoints ?? []) {
      if (endpoint.method !== "GET") {
        probes.push({ kind: endpoint.kind, url: endpoint.url, classification: "not_probed_non_get_method" });
        continue;
      }
      const host = new URL(endpoint.url).hostname.toLowerCase();
      const result = await probe(endpoint.url, APPROVED_PROBE_HOSTS);
      probes.push({ kind: endpoint.kind, url: endpoint.url, ...result });
    }
    sources.push({
      id: source.id,
      region: source.region,
      countryOrTerritory: source.countryOrTerritory,
      name: source.name,
      sourceType: source.sourceType,
      publicUrl: source.publicUrl,
      protocols: source.protocols,
      qualification: source.qualification,
      probes
    });
  }
  return {
    schema: "aionara.regional-discovery-inventory.v1",
    generatedAt: new Date().toISOString(),
    assurance: "bounded_public_https_get_only_no_registration_no_messages_no_posts",
    sourceCount: sources.length,
    endpointProbeCount: sources.reduce((n, source) => n + source.probes.length, 0),
    sources
  };
}

async function main() {
  const config = JSON.parse(readFileSync(CONFIG, "utf8"));
  const inventory = await buildInventory(config);
  const output = resolve(process.argv[2] ?? "regional-agent-ecosystems.json");
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(inventory, null, 2) + "\n");
  process.stdout.write(JSON.stringify({
    output,
    sourceCount: inventory.sourceCount,
    endpointProbeCount: inventory.endpointProbeCount,
    classifications: inventory.sources.flatMap(x => x.probes).map(x => x.classification)
  }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
