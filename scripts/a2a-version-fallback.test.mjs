import test from "node:test";
import assert from "node:assert/strict";
import { classifyMatrix, classifyProbeResponse } from "./a2a-version-fallback-lib.mjs";
import { safePostJson } from "../agent-card-check/lib.mjs";

const cell = classification => ({ classification });
const matrix = (a, b, c, d) => ({ A: cell(a), B: cell(b), C: cell(c), D: cell(d) });
const pass = "task_not_found_method_confirmed";
const fail = "jsonrpc_method_not_found";

const cases = [
  ["header selects method namespace", [pass, fail, fail, pass], "header_selects_versioned_method_namespace"],
  ["legacy only; header ignored", [pass, fail, pass, fail], "legacy_only_header_ignored"],
  ["method name selects namespace", [fail, pass, fail, pass], "method_name_selects_namespace_header_ineffective"],
  ["v1 only; explicit header required", [fail, fail, fail, pass], "v1_only_header_required"],
  ["lenient server accepts all combinations", [pass, pass, pass, pass], "lenient_accepts_all_combinations"],
  ["no tested method dispatch", [fail, fail, fail, fail], "no_tested_method_dispatch_observed"]
];

for (const [name, values, expected] of cases) {
  test(name, () => {
    const result = classifyMatrix(matrix(...values));
    assert.equal(result.classification, expected);
  });
}

test("authentication in any cell makes the entire matrix inconclusive", () => {
  const result = classifyMatrix(matrix(pass, "authentication_required", fail, pass));
  assert.equal(result.classification, "inconclusive_authentication_required");
});

test("VersionNotSupported is distinct from MethodNotFound", () => {
  const result = classifyMatrix(matrix(pass, fail, "version_not_supported", pass));
  assert.equal(result.classification, "version_not_supported_observed");
});

test("incomplete matrices are not interpreted", () => {
  assert.equal(classifyMatrix({ A: cell(pass) }).classification, "inconclusive_incomplete_matrix");
});

test("non-method responses are inconclusive", () => {
  assert.equal(classifyMatrix(matrix(pass, "transport_or_probe_error", fail, pass)).classification,
    "inconclusive_non_method_response");
});

test("requires a fresh matching JSON-RPC response id", () => {
  assert.equal(classifyProbeResponse({
    status: 200, value: { jsonrpc: "2.0", id: "fresh-id", error: { code: -32001 } }
  }, "fresh-id"), pass);
  assert.equal(classifyProbeResponse({
    status: 200, value: { jsonrpc: "2.0", id: "stale-id", error: { code: -32001 } }
  }, "fresh-id"), "not_matching_jsonrpc_response");
});

test("classifies VersionNotSupportedError separately", () => {
  assert.equal(classifyProbeResponse({
    status: 200, value: { jsonrpc: "2.0", id: "v", error: { code: -32009 } }
  }, "v"), "version_not_supported");
});

test("safePostJson rejects non-HTTPS targets before any network request", async () => {
  await assert.rejects(
    safePostJson("http://127.0.0.1/a2a", { jsonrpc: "2.0", id: "x", method: "GetTask", params: { id: "missing" } }),
    /only_public_https_urls_are_allowed/
  );
});

test("safePostJson rejects non-object JSON-RPC payloads", async () => {
  await assert.rejects(safePostJson("https://example.com/a2a", []), /json_rpc_payload_must_be_object/);
});

test("recognizes structured JSON-RPC authentication challenges", () => {
  assert.equal(classifyProbeResponse({
    status: 200,
    value: {
      jsonrpc: "2.0", id: "auth-id",
      error: {
        code: -32000,
        message: "Bearer session token required",
        data: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "AUTHENTICATION_REQUIRED" }]
      }
    }
  }, "auth-id"), "authentication_required");
});
