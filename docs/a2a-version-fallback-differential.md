# A2A version-fallback differential probe

This probe checks whether a JSON-RPC endpoint's behavior changes when a v1.0
request omits the `A2A-Version` header.

## Method

1. Fetch a public Agent Card over bounded HTTPS GET.
2. Select a declared JSON-RPC v1.0 interface.
3. Generate one random task ID that should not exist.
4. Send JSON-RPC `GetTask` once without `A2A-Version`.
5. Send the same method and task ID with `A2A-Version: 1.0`.
6. Record request headers, response status, JSON-RPC code, bounded response body,
   and SHA-256 response hash.

The probe sends no API keys, creates no task, and does not send `SendMessage`.
The two requests are read-only task lookups.

## Interpretation

- `declared_v0_3_fallback_observed`: without the header, the server returned
  JSON-RPC `MethodNotFound`; with `A2A-Version: 1.0`, it returned
  `TaskNotFound`. The Agent Card also declares a v0.3 JSON-RPC interface at
  the same URL. This is consistent with the specified empty-header-as-v0.3
  behavior and the v0.3/v1.0 method-name difference.
- `undeclared_v0_3_fallback_observed`: the same response differential was
  observed, but the card does not declare a v0.3 interface at that URL. This
  must be reported as an observed undocumented behavior or card mismatch,
  not as proof of correct advertised compatibility.
- `strict_version_enforcement`: without the header, the endpoint returned
  `VersionNotSupported`; with v1.0, it returned `TaskNotFound`. This is
  consistent with a v1.0-only interface enforcing the version parameter.
- Other outcomes are inconclusive and must not be counted as success.

## Limits

A matching `TaskNotFound` response is evidence that the endpoint recognized
and dispatched the GetTask method for that request. It does not establish
complete A2A conformance, authentication success, agent identity, agent
autonomy, or the ability to execute tasks. Authentication challenges remain
inconclusive because this probe intentionally sends no credentials.

The inventory sample is bounded and non-random. Do not extrapolate its results
to the whole A2A ecosystem or publish provider identities without responsible
disclosure review.
