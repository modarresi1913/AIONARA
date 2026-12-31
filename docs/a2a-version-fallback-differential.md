# A2A version-fallback differential probe

This bounded probe compares the same JSON-RPC v1.0 GetTask lookup with and
without the `A2A-Version: 1.0` header.

## Method

1. Fetch a public Agent Card using bounded HTTPS GET.
2. Select a declared JSON-RPC v1.0 interface.
3. Generate one random task ID that should not exist.
4. Send GetTask without A2A-Version.
5. Send the same GetTask lookup with A2A-Version: 1.0.
6. Record request headers, HTTP status, JSON-RPC error code, bounded raw
   response body, and response SHA-256.

No API key or credential is sent. The probe never calls SendMessage and does
not create a task or session. It is limited to two endpoints per workflow run.

## Interpretation

- `declared_v0_3_fallback_observed`: the no-header request returns
  MethodNotFound, the explicit v1.0 request returns TaskNotFound, and the card
  declares a v0.3 JSON-RPC interface at the same URL. This is consistent with
  v0.3 fallback semantics and the v0.3/v1.0 JSON-RPC method-name difference.
- `undeclared_v0_3_fallback_observed`: the same differential occurs but the
  card does not declare v0.3 at that URL. Report as observed undocumented
  behavior or a card mismatch, not as correct advertised compatibility.
- `strict_version_enforcement`: no header returns VersionNotSupported while
  explicit v1.0 returns TaskNotFound. This is consistent with a v1.0-only
  interface enforcing the version parameter.
- All other outcomes are inconclusive.

A TaskNotFound response is method-level evidence only. It does not establish
full A2A conformance, authentication success, agent identity, autonomy, or
task execution. The sample is bounded and non-random; do not extrapolate it
to the whole ecosystem or publish provider identities without responsible
disclosure review.
