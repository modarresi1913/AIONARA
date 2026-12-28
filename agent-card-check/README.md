# AIONARA Agent Card Check

A small, dependency-free GitHub Action and Node.js audit tool for public A2A Agent Cards.

## GitHub Action

After this action is merged and a version tag is published, add:

    - name: Check our public A2A card
      id: card
      uses: modarresi1913/AIONARA/agent-card-check@v1
      with:
        card: https://your-agent.example/.well-known/agent-card.json

    - name: Show audit digest
      run: echo "Card payload SHA-256: ${{ steps.card.outputs.payload_sha256 }}"

The action performs two independent HTTPS fetches, applies A2A protobuf field-presence/default handling, then applies A2A protobuf field-presence/default handling, then canonicalizes the unsigned Agent Card using RFC 8785, compares the payload SHA-256 values, validates the declared A2A interface fields, and verifies ES256 JWS signatures when a matching JWKS key can be resolved.

Optional inputs:

- jwks-url: an explicitly trusted JWKS URL. This overrides the card's jku.
- allow-cross-origin-jwks: allow a card-declared jku on a different origin. Defaults to false.
- require-signature: require a published signature. Defaults to false, because A2A Agent Card signatures are optional in the protocol.

## Local use

Requires Node.js 20 or newer. No npm install is needed.

    node agent-card-check/check.mjs --card https://your-agent.example/.well-known/agent-card.json --output agent-card-report.json

## What this checks

- The card is reachable over public HTTPS and returns JSON.
- Two independent fetches produce the same JCS SHA-256 over the unsigned card payload.
- A2A 1.x supportedInterfaces entries declare an absolute HTTPS url, protocolBinding, and protocolVersion.
- Security schemes are validated by version: v0.3 uses the OpenAPI-style type discriminator, while v1 uses the nested A2A SecurityScheme oneof shape.
- Legacy 0.3 cards are checked against their legacy required fields. A declared supportedInterfaces array is validated rather than silently ignored.
- If signatures are present, the protected JWS header must contain alg and kid. ES256 signatures are checked against the matching P-256 key in the selected JWKS.
- Signature byte differences are not treated as payload changes. The signatures property is excluded from the canonical payload digest.

## Important protocol boundary

**Missing iss or exp is not an A2A Agent Card defect.** A2A Agent Card signatures use the AgentCardSignature detached-JWS structure. For A2A 1.x, the specification requires alg and kid in the protected header; it does not require JWT payload claims such as iss, exp, or nbf. Legacy 0.3 signatures are reported as unverified, not invalid, because this verifier does not apply the v1 canonicalization/header profile to legacy cards. Do not report those claims as missing unless the card separately declares a custom JWT profile that requires them.

A2A Agent Card signatures are optional. An unsigned card is therefore reported as informational unless require-signature is true. A self-published JWKS proves that the signature matches a key served at that URL; it does not independently prove a legal identity, operator independence, or the truth of the card's claims.

The verifier currently implements ES256. Other algorithms are reported as unsupported, not as invalid signatures. Key expiry/revocation metadata is not yet evaluated; a cryptographically valid signature is not a full key-lifecycle or identity attestation. Cross-origin JWKS retrieval is blocked by default to avoid silently trusting an arbitrary key URL; use jwks-url for an explicitly trusted key source or opt in to allow-cross-origin-jwks.

The fetcher follows at most three HTTPS redirects, resolves and rejects non-public IP addresses, caps response size at 1 MiB, uses no credentials, and never sends an A2A task/message to the target agent.

## Report and exit status

The JSON report contains the two fetch URLs, payload digests, signature results, protocol findings, and explicit assurance boundaries.

- pass: no error findings.
- warning: no protocol/signature error, but one or more warnings remain.
- error: a reproducible schema, stability, or signature verification error.

A green result means this local check passed. It is not an AIONARA-issued trust certificate and does not prove that the agent's runtime works or that its operator is independent.
