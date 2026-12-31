# A2A version-fallback factorial probe

This probe uses a 2×2 design on each declared JSON-RPC AgentInterface. It
varies the version header and method name independently; it does not conflate
the two factors.

| Cell | A2A-Version | JSON-RPC method |
|---|---|---|
| A | absent | `tasks/get` |
| B | absent | `GetTask` |
| C | `1.0` | `tasks/get` |
| D | `1.0` | `GetTask` |

Header effects are compared at a fixed method (A↔C, B↔D). Method effects are
compared at a fixed header (A↔B, C↔D). The interaction is the change in
method dispatch associated with changing the version header.

## Interface is a separate factor

Every result records the exact AgentInterface `url`, `protocolVersion`,
and transport/binding. Interfaces are probed independently; results from a
declared v0.3 interface must not be pooled with results from a declared v1.0
interface. A URL advertised under multiple protocol versions remains multiple
interface records, not an implicit version negotiation result.

## Matrix signatures

A cell is a method-level pass only when the JSON-RPC response has the expected
fresh request ID and the TaskNotFound error code. MethodNotFound is a method
dispatch failure. VersionNotSupported is recorded as its own class and is
never collapsed into MethodNotFound.

| A | B | C | D | Interpretation |
|---|---|---|---|---|
| ✓ | ✗ | ✗ | ✓ | Header selects the versioned method namespace |
| ✓ | ✗ | ✓ | ✗ | Legacy method only; header has no observed effect |
| ✗ | ✓ | ✗ | ✓ | Method name selects dispatch; header has no observed effect |
| ✗ | ✗ | ✗ | ✓ | v1 method requires explicit v1.0 header |
| ✓ | ✓ | ✓ | ✓ | Lenient server accepts all combinations |
| ✗ | ✗ | ✗ | ✗ | No tested method dispatch observed |

Any authentication challenge makes the entire matrix inconclusive. Any
VersionNotSupported response yields a separate version-rejection
classification. Other mixed patterns, transport errors, malformed responses,
or mismatched IDs are inconclusive/ambiguous, not forced into one of the six
signatures.

## Integrity and safety guards

- One random nonexistent task ID is reused across all four cells in an
  interface matrix.
- Each cell receives a fresh JSON-RPC request ID; mismatched response IDs fail
  classification.
- The Agent Card is hashed immediately before and after the four cells. If
  hashes differ, discard the entire matrix.
- At most two AgentInterface records are tested per run: four sequential POSTs
  each, for a hard maximum of eight protocol POSTs.
- A 350 ms delay separates cells and a 500 ms delay separates interfaces.
- Public HTTPS only through the repository's SSRF-hardened request helper.
- No credentials, SendMessage, task creation, or session creation.

A TaskNotFound response is method-level evidence only. It does not establish
full A2A conformance, authentication success, agent identity, autonomy, or task
execution. The sample is bounded and non-random; do not extrapolate it to the
whole ecosystem or publish provider identities without responsible disclosure
review.


## First live self-probe (2026-12-31)

The first bounded run against AIONARA's public Agent Card completed one
advertised JSON-RPC interface:

- Card: `https://aionara.modarresi1913.workers.dev/.well-known/agent-card.json`
- Interface: `https://aionara.modarresi1913.workers.dev/a2a/v1`
- Advertised `protocolVersion`: `1.0`
- Card hash before and after the matrix: identical
- All four JSON-RPC response IDs matched their corresponding requests.
- One random nonexistent task ID was reused across all four cells.
- No task/session was created and no credentials were sent.

Observed cells:

| Cell | Result | Meaning |
|---|---|---|
| A: no header + `tasks/get` | `VersionNotSupported` (-32009) | The interface rejects the implicit legacy version. |
| B: no header + `GetTask` | `VersionNotSupported` (-32009) | Same version gate; method dispatch was not reached. |
| C: `A2A-Version: 1.0` + `tasks/get` | `MethodNotFound` (-32601) | Legacy method name is not accepted on this v1 interface. |
| D: `A2A-Version: 1.0` + `GetTask` | `AUTHENTICATION_REQUIRED` | Correct v1 method reached an authentication gate. |

**Matrix classification: `inconclusive_authentication_required`.** This is
not evidence of silent fallback, nor a complete conformance result. The
advertised v1.0 interface rejects requests that omit the version header;
the explicit v1 method is recognized far enough to return an authentication
challenge. Because credentials are intentionally not supplied, task lookup
cannot be confirmed. This is the expected safe boundary for this probe.

The report is retained as the GitHub Actions artifact
`a2a-version-factorial-report` (workflow run 52980514957). It is a one-card,
one-interface self-probe, not an ecosystem sample. A separate set of
independently operated public interfaces is required before making any
cross-provider claim.
