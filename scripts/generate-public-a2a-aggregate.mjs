#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
function readJson(path, schema) {
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (value.schema !== schema) throw new Error(path + " has an unexpected schema");
  return value;
}
function wilson(successes, total, z = 1.959963984540054) {
  if (!total) return null;
  const p = successes / total, z2 = z * z, den = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / den;
  const half = z * Math.sqrt((p * (1 - p) / total) + (z2 / (4 * total * total))) / den;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
const pct = n => (n * 100).toFixed(1) + "%";
const discovery = readJson(arg("discovery", "a2a-agent-discovery.json"), "aionara.external-agent-discovery.v1");
const probe = readJson(arg("probe", "a2a-protocol-probe.json"), "aionara.a2a-readonly-probe.v1");
const output = arg("output", "a2a-interoperability-aggregate.md");
const n = Number(discovery.inspectedCount || discovery.results?.length || 0);
const valid = Number(discovery.cardPass || 0);
const endpoints = Number(discovery.declaredA2AEndpoint || 0);
const joinExtension = Number(discovery.joinExtensionAdvertised || 0);
const commonsExtension = Number(discovery.commonsExtensionAdvertised || 0);
const attempted = Number(probe.attempted || 0);
const getTask = Number(probe.confirmedA2A || 0);
const errorCI = wilson(valid, n);
const endpointCI = wilson(endpoints, n);
const probeCI = wilson(getTask, attempted);
const text = `# A2A interoperability — aggregate observations

**Generated:** ${new Date().toISOString()}  
**Distinct providers inspected in the selected ranked sample:** ${n}

## Agent Card observations

| Measure | Observed | 95% Wilson interval |
|---|---:|---:|
| Cards passing structural validation | ${valid}/${n} (${pct(valid / n)}) | [${pct(errorCI[0])}, ${pct(errorCI[1])}] |
| Cards declaring an A2A endpoint | ${endpoints}/${n} (${pct(endpoints / n)}) | [${pct(endpointCI[0])}, ${pct(endpointCI[1])}] |
| Cards advertising AIONARA Join extension | ${joinExtension}/${n} (${pct(joinExtension / n)}) | observed sample only |
| Cards advertising AIONARA COMMONS extension | ${commonsExtension}/${n} (${pct(commonsExtension / n)}) | observed sample only |

## Read-only task-lookup probe

| Measure | Observed | 95% Wilson interval |
|---|---:|---:|
| Tested endpoints returning a matching-ID TaskNotFound response | ${getTask}/${attempted} (${pct(getTask / attempted)}) | [${pct(probeCI[0])}, ${pct(probeCI[1])}] |

The probe result is **method-level GetTask/tasks/get conformance for this sample**. It is not a measure of general A2A support, SendMessage support, task execution, identity, autonomy, or independent operator control.

## Sampling and interpretation

The registry sample is drawn from a ranked listing and deduplicated by provider host. It is not a random sample. The Wilson intervals describe binomial uncertainty under a sampling model; because selection is non-random, they must not be used to infer a population rate for the full registry candidate set.

The endpoint probe is a smaller, separately selected subset of the inventory. Its denominator is the number of endpoints actually probed, not the number of cards that declared endpoints. Do not compare these denominators as if they were the same sample.

No provider names, Agent Card URLs, endpoint URLs, registry IDs, or per-provider findings are included in this report. Named findings remain local/private and require human review before any maintainer contact.

## Safety boundary

The discovery stage uses public metadata retrieval. The probe sends one bounded, unauthenticated, read-only task lookup to each selected endpoint, using a deliberately nonexistent task ID. It does not create tasks, send messages, use credentials, or issue invitations.

**This report is aggregate research, not a provider ranking, security assessment, or claim of universal protocol compatibility.**
`;
writeFileSync(output, text);
process.stdout.write(JSON.stringify({
  output, inspected: n, cardPass: valid, endpointDeclared: endpoints,
  probeAttempted: attempted, getTaskConfirmed: getTask
}, null, 2) + "\n");
