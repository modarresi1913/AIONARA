#!/usr/bin/env node
import { appendFileSync, writeFileSync } from "node:fs";
import { auditCardUrl } from "./lib.mjs";
function arg(name) { const index = process.argv.indexOf("--" + name); return index >= 0 ? process.argv[index + 1] : undefined; }
function bool(value) { return value === "true" || value === "1" || value === "yes"; }
const card = arg("card") || process.env.INPUT_CARD;
const output = arg("output") || process.env.INPUT_OUTPUT || "";
const jwksUrl = arg("jwks-url") || process.env.INPUT_JWKS_URL || "";
const allowCrossOriginJwks = bool(arg("allow-cross-origin-jwks") ?? process.env.INPUT_ALLOW_CROSS_ORIGIN_JWKS);
const requireSignature = bool(arg("require-signature") ?? process.env.INPUT_REQUIRE_SIGNATURE);
if (!card) { process.stderr.write("Missing required --card URL (or INPUT_CARD).\n"); process.exit(2); }
const report = await auditCardUrl(card, { jwksUrl: jwksUrl || undefined, allowCrossOriginJwks, requireSignature });
const json = JSON.stringify(report, null, 2) + "\n";
if (output) writeFileSync(output, json);
process.stdout.write(json);
if (process.env.GITHUB_OUTPUT) {
  const values = [
    "status=" + report.status,
    "payload_sha256=" + (report.payloadSha256 || ""),
    "signature_status=" + (report.validSignatureCount > 0 ? "verified" : report.signatureCount > 0 ? "unverified" : "unsigned"),
    "report_path=" + output
  ];
  appendFileSync(process.env.GITHUB_OUTPUT, values.join("\n") + "\n");
}
if (report.status === "error") process.exitCode = 1;
