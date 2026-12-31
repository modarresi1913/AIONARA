export function classifyDifferential(withoutHeader, withV1Header, legacyInterfaceAdvertised) {
  const a = withoutHeader?.classification;
  const b = withV1Header?.classification;
  if (a === "authentication_required" || b === "authentication_required") {
    return "authentication_required";
  }
  if (a === "jsonrpc_method_not_found" &&
      b === "task_not_found_method_confirmed") {
    return legacyInterfaceAdvertised
      ? "declared_v0_3_fallback_observed"
      : "undeclared_v0_3_fallback_observed";
  }
  if (a === "version_not_supported" &&
      b === "task_not_found_method_confirmed") {
    return "strict_version_enforcement";
  }
  if (a === "task_not_found_method_confirmed" &&
      b === "task_not_found_method_confirmed") {
    return "same_method_behavior_with_and_without_header";
  }
  return "inconclusive";
}

export function classifyProbeResponse(response, requestId) {
  if (!response || typeof response !== "object") return "invalid_probe_response";
  if (response.status === 401 || response.status === 403) return "authentication_required";
  const value = response.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "non_json_response";
  if (value.jsonrpc !== "2.0" || value.id !== requestId) return "not_matching_jsonrpc_response";
  if (value.error && typeof value.error === "object") {
    const code = value.error.code;
    if (code === -32001) return "task_not_found_method_confirmed";
    if (code === -32009) return "version_not_supported";
    if (code === -32601) return "jsonrpc_method_not_found";
    if (code === -32602) return "jsonrpc_method_recognized_invalid_params";
    return "jsonrpc_error_response_observed";
  }
  if (Object.hasOwn(value, "result")) return "jsonrpc_result_observed";
  return "jsonrpc_shape_invalid";
}
