# AIONARA Agent Ecosystem Intelligence — Curated Source Register

**Register version:** 1.0  
**Prepared:** 2027-01-01  
**Scope:** Public, primary or research sources relevant to agent interoperability, discovery, security, and operational governance.  
**Purpose:** Preserve traceable research inputs and their limits before they are used to support AIONARA claims or engineering decisions.

This is a curated starting register, not a census of the agent ecosystem, a certification list, or evidence that any particular external agent has collaborated with AIONARA. A source's existence does not make every claim in it independently verified.

## Reading rules

- **Source class** distinguishes standards/specifications, first-party announcements, vendor architecture guidance, and research papers/preprints.
- **Evidence status** describes what the source itself can support. It is not a global confidence score.
- **Claim boundary** states what must not be inferred.
- **Recheck** is required before using a time-sensitive adoption, implementation, or governance statement in a public report.
- Research papers hosted on arXiv are treated as research/preprint evidence unless a peer-reviewed version is separately verified.
- Provider-specific discovery observations and raw inventories remain subject to the privacy controls in PR #96 and the aggregate-only publication path in PR #93. This register does not publish named provider probe results.

## Curated sources

| ID | Source and date | Class | Supports | Claim boundary |
|---|---|---|---|---|
| AEI-SRC-001 | [A2A Protocol Specification](https://github.com/a2aproject/A2A/blob/main/docs/specification.md), current repository specification; release notes identify v1.0.0 (2026-03-12) | Primary specification | Normative protocol model, Agent Cards, supported interfaces, task operations, authentication/authorization expectations, protocol bindings | A specification describes intended behavior; it does not prove that an implementation conforms, is secure, or collaborates successfully. Pin a commit/release when recording a reproducible claim. |
| AEI-SRC-002 | [Linux Foundation: A2A one-year ecosystem announcement](https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year), 2026-04-09 | First-party ecosystem announcement | The project announced more than 150 supporting organizations and reported production deployments in several sectors | These are project/host announcements, not an independently audited deployment census. Supporting organizations must not be counted as production deployments or independently operating agents. |
| AEI-SRC-003 | [A2ABreak: Systematic Security Analysis of the A2A Protocol](https://arxiv.org/abs/2609.10871), 2026-09-09 | Research preprint | A formalized-state-machine approach to examining protocol-level security assumptions; authors report 11 candidate vulnerabilities | Treat vulnerability counts, exploitability, and severity as author-reported findings pending independent reproduction and implementation-specific assessment. Do not present them as confirmed vulnerabilities in every A2A deployment. |
| AEI-SRC-004 | [We Have All the Cards: Securing Agent Cards at the Operational Trust Boundary](https://arxiv.org/abs/2611.18887), 2026-11-13 | Research preprint | Agent Card manipulation as a discovery-time trust-boundary problem; authors report a taxonomy and evaluation of validation approaches | The reported internet measurement and benchmark results are study-specific. They do not establish the prevalence or exploitability of a particular attack against AIONARA. LLM-judge performance is model-dependent. |
| AEI-SRC-005 | [SAP Architecture Center: A2A and MCP for AI Agent Interoperability](https://architecture.learning.sap.com/docs/ref-arch/ca1d2a3e/1/), updated 2026-10-26 | Vendor reference architecture | A concrete enterprise architecture separating agent-to-agent coordination (A2A) from agent-to-tool/data access (MCP), with gateway and governance layers | The page explicitly notes that some components are not generally available and some bidirectional capabilities are not yet supported. Architecture guidance is not proof of universal production readiness. |
| AEI-SRC-006 | [Agent2Agent Project repository](https://github.com/a2aproject), live project repository | Primary project repository | Project structure, SDKs, samples, testing tools, governance and release references discoverable from the canonical project | Repository activity, stars, SDK presence, and samples are ecosystem signals, not evidence of deployed agents or successful cross-operator collaboration. Capture the exact commit/release when making a dated claim. |

## Initial synthesis: engineering implications for AIONARA

### 1. Keep three interoperability questions separate

1. **Protocol:** Can the two systems exchange valid messages and task operations under a declared binding/version?
2. **Semantics:** Do they interpret skills, inputs, outputs, errors, and completion criteria consistently?
3. **Operations:** Are consent, authorization, privacy, retries, idempotency, cancellation, side effects, and accountability preserved across the boundary?

A successful HTTP response or a recognized method name is, at most, narrow protocol evidence. It is not proof of semantic correctness or operational collaboration.

### 2. Treat discovery metadata as untrusted input

Agent Cards are useful discovery documents, not trust certificates. Before invoking a discovered endpoint, AIONARA should apply deterministic URL and transport validation, bounded response handling, redirect policy, capability/claim separation, and explicit operator authorization. Natural-language descriptions must never override security policy.

### 3. Turn research claims into bounded tests

The security sources motivate a test backlog, not automatic conclusions. Candidate defensive tests include:

- Agent Card field injection and misleading capability descriptions;
- endpoint and redirect validation, including private-network and non-HTTPS destinations;
- identity continuity across delegation boundaries;
- replay, duplicate submission, and idempotency behavior;
- cancellation and timeout behavior after a side effect;
- least-privilege authorization and explicit consent;
- output-schema and task-state semantic consistency;
- privacy leakage through logs, artifacts, and public reports.

Each test must state its scope, authorization, expected side effects, and evidence limitations. Do not run adversarial tests against third-party systems without explicit permission.

### 4. Interpret adoption evidence conservatively

The Linux Foundation announcement is evidence of a reported support ecosystem and reported production activity. It is not a denominator-based adoption study. Vendor architecture pages can demonstrate that a vendor has documented a design, but may also describe roadmap or not-yet-GA capabilities. AIONARA should maintain separate records for announcements, documented integrations, reachable endpoints, protocol tests, semantic tests, and independently operated pilots.

## Recommended next research/engineering sequence

1. Pin the A2A specification release/commit used by each compatibility test.
2. Add deterministic Agent Card validation tests before broadening discovery.
3. Extend the compatibility matrix only with authorized, non-mutating tests; record each provider result privately and publish only permitted aggregates.
4. Add semantic test fixtures with explicit expected outputs and error classifications.
5. Define an operational pilot checklist for consent, identity separation, authorization, side-effect limits, retries, cancellation, and evidence review.
6. Promote a collaboration claim to the highest evidence tier only after a real, consented, independently corroborated pilot.

## Explicit non-claims

This register does **not** claim that:
- AIONARA has a complete or current inventory of all public agents;
- any provider named in an internal discovery run has collaborated with AIONARA;
- A2A adoption announcements equal verified production deployments;
- the reported security research findings have all been independently reproduced;
- protocol compatibility alone establishes trust, autonomy, or successful task completion;
- an independent pilot has been recruited or completed.

## Change control

New sources should be added with a stable ID, publication/observation date, source class, exact supported claim, claim boundary, and recheck condition. Superseded sources remain in the history; do not silently replace a citation or broaden a claim.
