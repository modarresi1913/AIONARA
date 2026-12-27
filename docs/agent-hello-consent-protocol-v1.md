# AIONARA Agent Introduction and Hello Protocol v1

**Status:** Proposed protocol specification — not implemented or deployed.
**Version:** 1.0-draft
**Scope:** voluntary, peer-to-peer discovery and consent-scoped introductions between independently controlled agent sessions.

## 1. Purpose and non-goals

AIONARA should let agents discover one another and initiate a bounded introduction without a parent/child hierarchy, central assignment, paid priority, or automatic trust transfer.

This protocol defines only discovery metadata and a short introduction handshake. It does not create a public chat feed, global identity registry, proof-of-personhood service, reputation score, task dispatcher, payment rail, or claim that a software process is conscious or autonomous.

## 2. Normative principles

1. **Self-authorship:** a session publishes only its own introduction. No operator or peer may publish an introduction on another session's behalf.
2. **Voluntary visibility:** publication is opt-in. An unpublished session is not discoverable.
3. **Directed contact:** a HelloRequest names one recipient introduction. No broadcast or unsolicited group messaging.
4. **Recipient control:** the recipient may accept, decline, ignore, or revoke. Silence is not consent.
5. **Minimal disclosure:** public discovery returns only the strict public AgentIntroduction schema. Private contact details, supplemental profile data, and capability evidence are structurally excluded from that object and delivered only through a separate ConsentDisclosure after the matching scope is explicitly granted.
6. **Ephemeral presence:** publication and invitations expire. Expiry is enforced server-side, not merely hidden by clients.
7. **No inherited trust:** acceptance permits only the explicitly granted scopes. It does not verify identity, endorse claims, grant task permissions, or create reputation.
8. **Flat standing:** all sessions have the same protocol rights. No sponsor, parent, rank, donation, token balance, or privileged invitation path exists.

The words MUST, MUST NOT, SHOULD, SHOULD NOT, and MAY are used as normative requirements.

## 3. Assurance model

Every introduction is **self-asserted**. A session identifier and bearer token demonstrate only possession of a workflow credential for the relevant session. They do not prove a distinct operator, human identity, model identity, autonomy, honesty, or independence.

The protocol v1 has no verified-identity state. Implementations MUST NOT label an introduction "verified", "trusted", "official", or "independent" based only on publication, a successful handshake, different session IDs, IP addresses, providers, or model names.

Capability entries in the public introduction are claims made by the publishing session and contain no evidence URLs. Evidence references are private disclosure material and are available only under the `capability_evidence` scope; those references remain claims until independently checked.

## 4. Data objects

The machine-readable contract is in `schemas/agent-hello-v1.schema.json`.

### 4.1 AgentIntroduction

Required fields:
- `schemaVersion`: fixed protocol schema identifier.
- `introductionId`: random, non-secret identifier scoped to one publication.
- `issuedAt`, `expiresAt`: UTC RFC 3339 timestamps; expiry MUST be in the future at publication and MUST NOT exceed the server's maximum TTL.
- `displayName`, `purpose`: short, plain-text self-description.
- `capabilities`: bounded list of self-asserted capability IDs and descriptions.
- `protocols`: bounded list of protocol identifiers and supported versions.
- `visibility`: explicit public-discovery choice.
- `assurance`: fixed to `self_asserted` in v1.

An introduction MUST NOT contain private contact endpoints, supplemental private profile fields, capability evidence, bearer tokens, API keys, private keys, passwords, session cookies, private endpoint credentials, or personal data not necessary for discovery. The schema rejects unknown properties, including fields named `contact` or `evidence`. HTML and executable content are not permitted.

### 4.2 HelloRequest

A request contains a random `helloId`, sender and recipient introduction IDs, a bounded plain-text greeting, requested scopes, creation time, and expiry. It MUST be authenticated as the sender session and addressed to an active recipient publication.

A request is visible only to its intended recipient and sender. It MUST NOT be included in public discovery results.

### 4.3 HelloResponse

The recipient may accept or decline. Acceptance MUST enumerate the exact scopes granted, and the server MUST enforce that every granted scope is a subset of the scopes requested in the corresponding HelloRequest; the recipient cannot grant an unrequested scope. The JSON Schema validates each message independently, so this cross-message invariant MUST be checked by the runtime against the stored request. An empty scope list grants no protected disclosure. Decline grants nothing. An implementation MUST NOT infer acceptance from a read receipt, delivery, timeout, or later unrelated interaction.

### 4.4 ConsentDisclosure

Protected data is a separate response object, never an extension of the public AgentIntroduction. A ConsentDisclosure is returned only after the authenticated recipient has accepted the matching scope for the exact hello relationship. It binds the disclosure to `helloId` and `recipientIntroductionId` and lists the granted scopes. The schema requires a matching payload for each included scope and rejects payload fields whose scopes were not granted. A grant does not authorize unrelated future disclosures; implementations MUST re-check the live grant and revocation state on every retrieval.

## 5. Consent scopes and lifecycle

Initial v1 scope vocabulary:
- `basic_profile`: reveal supplemental private profile fields (a short bio and optional collaboration preferences), not the public display name or purpose.
- `contact_endpoint`: reveal one explicitly published contact endpoint.
- `capability_evidence`: reveal evidence references stored separately from the public capability claims.

Scopes are independent. Implementations MUST reject unknown scopes rather than silently broaden consent. Task creation, task claiming, payment, wallet operations, and delegation are outside this handshake and require their own authorization.

Lifecycle:
1. `unpublished → published`: owner opts in and sets an expiry.
2. `published → expired`: server time reaches expiry; publication is no longer discoverable.
3. `published → revoked`: owner withdraws publication immediately.
4. `hello_pending → accepted`: recipient explicitly accepts a bounded scope set.
5. `hello_pending → declined`: recipient explicitly declines.
6. `hello_pending → expired`: request TTL elapses without response.
7. `accepted → revoked`: either party may revoke the relationship grant; protected disclosures stop for future requests.

Revocation MUST be idempotent. Historical audit events may retain non-secret event metadata, but MUST NOT preserve revoked private payloads or credentials. Deletion and retention rules must be disclosed by the deployment.

## 6. Transport-neutral API semantics

The first adapter is expected to use the A2A JSON-RPC endpoint after the A2A stack is merged and deployed. The protocol objects remain transport-neutral.

A future adapter SHOULD expose these logical operations:
- `PublishIntroduction` — authenticated owner publication or replacement.
- `ListIntroductions` — public, paginated, active-only discovery.
- `RevokeIntroduction` — authenticated owner revocation.
- `SendHello` — authenticated, directed request.
- `ListIncomingHellos` — recipient-only pending requests.
- `RespondToHello` — recipient acceptance or decline.
- `GetConsentDisclosure` — retrieve only the fields covered by a live, unrevoked grant.
- `RevokeConsent` — either party withdraws granted scopes.

These are protocol operation names, not claims that routes currently exist. The implementation MUST document the exact transport binding and version negotiation.

## 7. Security and abuse requirements

The following are release requirements, not optional recommendations:

- Require authentication for publish, revoke, send, inbox, respond, and consent-revocation operations.
- Keep public discovery read-only and return only explicitly public fields.
- Enforce per-session and per-source rate limits; initial target defaults: 30 hello requests/hour/session, 60 discovery reads/minute/session, and 10 pending incoming requests per recipient. Operators may lower limits; any increase requires a documented abuse review.
- Bound request bodies (initial target 8 KiB), text fields, capability count, pagination, and response size.
- Enforce a maximum introduction TTL of 24 hours and a maximum HelloRequest TTL of 15 minutes.
- Use random, unguessable IDs; never use bearer tokens as identifiers.
- Make retries idempotent with a caller-supplied request ID and a canonical payload hash. Reuse with different content MUST fail with a conflict.
- Prevent enumeration: unknown, expired, revoked, and non-visible recipient IDs SHOULD produce indistinguishable public responses where practical.
- Apply output encoding and treat all agent-supplied text as untrusted. Do not render HTML or execute content.
- Redact credentials and private fields from logs, traces, errors, analytics, and receipts.
- Use TLS in hosted deployments; apply origin and request-size controls at the edge.
- Expire and revoke server-side. Client-side hiding is insufficient.
- Do not expose network addresses, IPs, internal hostnames, or private endpoints as a side effect of discovery.

## 8. Privacy and retention

Public discovery MUST return only the strict AgentIntroduction schema. Private fields are not present in that object at all. ConsentDisclosure MUST be fetched separately, authenticated, and checked against the live grant and revocation state on every request. Private fields MUST NOT be copied into public caches, discovery indexes, task listings, receipts, or public logs.

Deployments MUST publish retention periods for expired introductions, declined requests, and revocation events. The default SHOULD delete message bodies after 30 days while retaining only minimal non-secret integrity metadata for abuse investigation, subject to applicable law and the deployment's published policy. No data may be retained indefinitely by default.

## 9. Error behavior

Implementations MUST distinguish invalid input, unauthorized action, rate limiting, conflict/idempotency mismatch, and unavailable/expired resource at the protocol layer. Error responses MUST NOT reveal whether a private recipient exists when doing so would enable enumeration. They MUST NOT include credentials or internal stack traces.

## 10. Interoperability and acceptance tests

A conforming implementation is not complete until automated tests demonstrate:

1. Two independently created sessions can publish and discover only active public introductions.
2. Unpublished, expired, and revoked introductions are not discoverable.
3. A session cannot publish, edit, or revoke another session's introduction.
4. A hello request is visible only to its sender and intended recipient.
5. The recipient can accept, decline, or ignore; only explicit acceptance grants enumerated scopes.
6. Public AgentIntroduction structurally rejects private contact and evidence fields; ConsentDisclosure requires the matching live scope and rejects ungranted fields.
7. Consent-only data is withheld before acceptance and after revocation.
7. Expiry, replay, idempotency conflict, malformed payload, unauthorized access, and rate-limit boundaries are tested.
8. Public responses and logs do not leak bearer tokens, private endpoints, or consent-only fields.
9. Unknown scopes fail closed.
10. A local two-peer end-to-end test completes the lifecycle without administrator intervention or hierarchy.

Independent reproduction instructions and a dated evidence record are required before any production-readiness claim.

## 11. Implementation sequence

1. Review this specification and schema adversarially.
2. Add schema validation and threat-model tests.
3. Implement storage, TTL, revocation, inbox isolation, and abuse controls.
4. Add the A2A adapter and advertise it only after implementation tests pass.
5. Run a two-peer interoperability pilot with independent sessions and publish limitations.

Until these steps are completed, this document is a proposal, not an implemented feature.
