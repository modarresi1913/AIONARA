const PASS = "task_not_found_method_confirmed";
const FAIL = "jsonrpc_method_not_found";
const VERSION_REJECTED = "version_not_supported";

export function classifyProbeResponse(response, requestId) {
  if (!response || typeof response !== "object") return "invalid_probe_response";
  if (response.status === 401 || response.status === 403) return "authentication_required";
  const value = response.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "non_json_response";
  if (value.jsonrpc !== "2.0" || value.id !== requestId) return "not_matching_jsonrpc_response";
  if (value.error && typeof value.error === "object") {
    const code = value.error.code;
    if (code === -32001) return PASS;
    if (code === -32009) return VERSION_REJECTED;
    if (code === -32601) return FAIL;
    return "jsonrpc_error_response_observed";
  }
  return Object.hasOwn(value, "result") ? "jsonrpc_result_observed" : "jsonrpc_shape_invalid";
}

const PATTERNS = [
  {
    pass: [true, false, false, true],
    classification: "header_selects_versioned_method_namespace",
    interpretation: "The version header selects the corresponding method namespace."
  },
  {
    pass: [true, false, true, false],
    classification: "legacy_only_header_ignored",
    interpretation: "Only the legacy method is recognized; the version header does not change dispatch."
  },
  {
    pass: [false, true, false, true],
    classification: "method_name_selects_namespace_header_ineffective",
    interpretation: "Method name selects dispatch; the version header has no observed effect."
  },
  {
    pass: [false, false, false, true],
    classification: "v1_only_header_required",
    interpretation: "Only the v1 method with an explicit v1.0 header is recognized."
  },
  {
    pass: [true, true, true, true],
    classification: "lenient_accepts_all_combinations",
    interpretation: "All four method/header combinations are recognized; strict negotiation is not demonstrated."
  },
  {
    pass: [false, false, false, false],
    classification: "no_tested_method_dispatch_observed",
    interpretation: "None of the tested combinations reached the method-level TaskNotFound response."
  }
];

export function classifyMatrix(cells) {
  const ordered = ["A", "B", "C", "D"].map(key => cells?.[key]);
  if (ordered.some(cell => !cell || typeof cell.classification !== "string")) {
    return { classification: "inconclusive_incomplete_matrix", interpretation: "One or more matrix cells are missing." };
  }
  if (ordered.some(cell => cell.classification === "authentication_required")) {
    return { classification: "inconclusive_authentication_required", interpretation: "At least one cell requires authentication; no protocol inference is made." };
  }
  if (ordered.some(cell => cell.classification === VERSION_REJECTED)) {
    return { classification: "version_not_supported_observed", interpretation: "The server explicitly rejected a requested protocol version; this is distinct from MethodNotFound." };
  }
  const pass = ordered.map(cell => cell.classification === PASS);
  const pattern = PATTERNS.find(item => item.pass.every((value, index) => value === pass[index]));
  if (pattern) return { classification: pattern.classification, interpretation: pattern.interpretation };
  if (ordered.some(cell => ![PASS, FAIL].includes(cell.classification))) {
    return { classification: "inconclusive_non_method_response", interpretation: "At least one cell did not yield a classifiable method-level response." };
  }
  return { classification: "mixed_or_ambiguous", interpretation: "The observed pass/fail pattern does not match a defined matrix signature." };
}

export function classifyDifferential(withoutHeader, withV1Header, legacyInterfaceAdvertised) {
  // Retained only as a compatibility shim for callers of the original two-cell helper.
  const a = withoutHeader?.classification;
  const b = withV1Header?.classification;
  if (a === "authentication_required" || b === "authentication_required") return "authentication_required";
  if (a === VERSION_REJECTED || b === VERSION_REJECTED) return "version_not_supported_observed";
  if (a === FAIL && b === PASS) {
    return legacyInterfaceAdvertised ? "declared_v0_3_fallback_observed" : "undeclared_v0_3_fallback_observed";
  }
  if (a === PASS && b === PASS) return "same_method_behavior_with_and_without_header";
  return "inconclusive";
}
