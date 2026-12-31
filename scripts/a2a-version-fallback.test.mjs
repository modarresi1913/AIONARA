import test from "node:test";
import assert from "node:assert/strict";
import { classifyDifferential, classifyProbeResponse } from "./a2a-version-fallback-lib.mjs";

test("identifies declared v0.3 fallback plus successful v1.0 method dispatch", () => {
  assert.equal(classifyDifferential(
    { classification: "jsonrpc_method_not_found" },
    { classification: "task_not_found_method_confirmed" }, true
  ), "declared_v0_3_fallback_observed");
});

test("does not hide an undeclared legacy fallback", () => {
  assert.equal(classifyDifferential(
    { classification: "jsonrpc_method_not_found" },
    { classification: "task_not_found_method_confirmed" }, false
  ), "undeclared_v0_3_fallback_observed");
});

test("distinguishes strict v1.0 version enforcement", () => {
  assert.equal(classifyDifferential(
    { classification: "version_not_supported" },
    { classification: "task_not_found_method_confirmed" }, false
  ), "strict_version_enforcement");
});

test("authentication challenges remain inconclusive", () => {
  assert.equal(classifyDifferential(
    { classification: "authentication_required" },
    { classification: "task_not_found_method_confirmed" }, false
  ), "authentication_required");
});

test("requires a matching JSON-RPC response id", () => {
  assert.equal(classifyProbeResponse({
    status: 200, value: { jsonrpc: "2.0", id: "x", error: { code: -32001 } }
  }, "x"), "task_not_found_method_confirmed");
  assert.equal(classifyProbeResponse({
    status: 200, value: { jsonrpc: "2.0", id: "wrong", error: { code: -32001 } }
  }, "x"), "not_matching_jsonrpc_response");
});
