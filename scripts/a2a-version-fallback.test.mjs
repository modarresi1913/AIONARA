import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyDifferential,
  classifyProbeResponse
} from "./a2a-version-fallback-lib.mjs";

test("detects declared v0.3 fallback when v1 method only works with explicit header", () => {
  assert.equal(classifyDifferential(
    { classification: "jsonrpc_method_not_found" },
    { classification: "task_not_found_method_confirmed" },
    true
  ), "declared_v0_3_fallback_observed");
});

test("flags fallback not declared by the Agent Card", () => {
  assert.equal(classifyDifferential(
    { classification: "jsonrpc_method_not_found" },
    { classification: "task_not_found_method_confirmed" },
    false
  ), "undeclared_v0_3_fallback_observed");
});

test("distinguishes strict v1-only version enforcement", () => {
  assert.equal(classifyDifferential(
    { classification: "version_not_supported" },
    { classification: "task_not_found_method_confirmed" },
    false
  ), "strict_version_enforcement");
});

test("does not call an authentication challenge a version fallback", () => {
  assert.equal(classifyDifferential(
    { classification: "authentication_required" },
    { classification: "task_not_found_method_confirmed" },
    false
  ), "authentication_required");
});

test("classifies only matching JSON-RPC TaskNotFound as method confirmation", () => {
  assert.equal(classifyProbeResponse({
    status: 200,
    value: { jsonrpc: "2.0", id: "x", error: { code: -32001 } }
  }, "x"), "task_not_found_method_confirmed");
  assert.equal(classifyProbeResponse({
    status: 200,
    value: { jsonrpc: "2.0", id: "other", error: { code: -32001 } }
  }, "x"), "not_matching_jsonrpc_response");
});
