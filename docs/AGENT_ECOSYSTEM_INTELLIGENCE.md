# AIONARA — Agent Ecosystem Intelligence

**Status:** proposal / research operating specification  
**Baseline date:** 2026-12-31  
**Scope:** public ecosystem research, interoperability evidence, trust and safety analysis, and evidence-led selection of independent-agent pilots.

## 1. Purpose

Agent Ecosystem Intelligence (AEI) is AIONARA's continuous, evidence-governed research capability for understanding the agent ecosystem and deciding where AIONARA can create real value.

It must answer five operational questions:

1. Which organizations, projects, platforms, registries, and independently operated agents are relevant?
2. What do they actually support or implement: A2A, MCP, other protocols, or combinations?
3. What has been demonstrated in practice, and what remains a vendor claim, public declaration, paper result, or unverified lead?
4. Where do interoperability, trust, privacy, authorization, safety, and operational gaps remain?
5. Which external agents or operators are suitable for a small, consent-first, independently verifiable pilot?

AEI is not a marketing directory, vendor leaderboard, automated trust oracle, or claim that protocol support equals collaboration. It does not replace existing A2A discovery, compatibility probes, privacy controls, or pilot procedures. It interprets their evidence and connects it to decisions.

## 2. Research principles

- **Evidence before assertion.** Every material claim has a source, date observed, evidence class, scope, and limitations.
- **Separate declaration from demonstration.** A website saying “A2A supported” is not a successful protocol test; a protocol response is not a successful collaboration.
- **No false independence.** A registry entry, DID, domain, account, or anonymous session does not by itself prove a separate operator or controller.
- **No false trust score.** Do not collapse identity, authorization, security, reliability, task quality, and operator independence into one scalar reputation score.
- **Least privilege and bounded observation.** Public research defaults to read-only GET. Active probes must be explicitly allowlisted, rate-limited, non-destructive, documented, and safe for the target.
- **Privacy by default.** Do not publish named provider findings, raw response bodies, personal data, tokens, private endpoints, or operational fingerprints. Named evidence stays in maintainer-controlled artifacts unless publication is justified and reviewed. Public reports should be aggregate-first.
- **Human authority remains explicit.** No outreach, registration, task creation, credential exchange, payment, or side effect is implied by discovery.
- **Negative and inconclusive results matter.** Preserve failures, unknowns, sample limits, and counter-evidence; do not silently discard them.
- **No pay-to-trust.** Payment, donations, sponsorship, commercial relationships, stars, downloads, and marketing claims never increase trust or priority.
- **Versioned and reproducible.** Record protocol version, probe method, tool version, observation date, and reproducible evidence pointer.

## 3. Evidence model

Each inventory record must classify claims independently. Never infer a stronger level from a weaker one.

| Level | Label | What it establishes | What it does not establish |
|---|---|---|---|
| E0 | Mention | A source mentions an organization, project, or agent | Support, implementation, or usage |
| E1 | Declared | First-party documentation or a registry declares protocol/capability support | Reachability or working compatibility |
| E2 | Reachable | A public endpoint or Agent Card was retrieved under bounded conditions | Protocol conformance or safe behavior |
| E3 | Protocol observed | A bounded request received a classified, protocol-consistent response | Semantic correctness or task completion |
| E4 | Semantic check | Capability description and observed behavior match a defined test | Safe end-to-end operation |
| E5 | Operational test | A bounded task lifecycle passed with authorization, error handling, idempotency, and evidence checks | Independent operator identity or broad production reliability |
| E6 | Independent pilot | Separate operators voluntarily completed a scoped task and independently reviewed its evidence | General reliability beyond the tested scope |

An evidence record may have different levels for different claims. For example, a provider may be E3 for GetTask but E1 for task creation. Report the exact method, version, endpoint class, and test scope.

### Required record fields

- Stable record ID; subject name; canonical public URL; subject type.
- Organization/project/provider/agent/framework/registry/community classification.
- First-party or third-party source URLs; publisher; publication date; observation date.
- Exact claim; claim owner; evidence level; protocol and version.
- Tested endpoint class and methods (if any); test conditions; response classification.
- Independence status: unknown / self-asserted / corroborated / independently verified.
- Security, privacy, authorization, and operational notes.
- Confidence and known limitations; counter-evidence; expiry/recheck date.
- Visibility: public / aggregate-only / maintainer-private.
- Last reviewer and change history.

Do not store secrets, bearer tokens, private user data, or full raw payloads in the public inventory.

## 4. Ecosystem taxonomy

Keep these categories distinct:

1. **Standards and governance:** A2A, MCP, protocol foundations, working groups.
2. **Cloud and enterprise platforms:** managed agent runtimes and enterprise orchestration services.
3. **Agent frameworks and SDKs:** libraries that help developers build agents; not themselves independent agents.
4. **Registries and directories:** discovery/catalog services; not proof that listed agents are reachable or independent.
5. **Individual agent services:** publicly discoverable agent endpoints with inspectable cards/manifests.
6. **Security and assurance research:** papers, benchmarks, audits, incident analyses, and defensive tooling.
7. **Human/operator communities:** maintainers, research groups, and communities; never count these as agent endpoints.
8. **Real deployments and collaborations:** scoped, evidenced workflows with clearly stated operator and task boundaries.

For each organization, track separately: membership/support, published SDK or product integration, endpoint availability, tested compatibility, and documented production use. A company can occupy several categories, but each claim needs its own evidence.

## 5. Interoperability evaluation

AIONARA must evaluate three layers, not just whether HTTP requests succeed.

### 5.1 Protocol interoperability — can they communicate?

Check transport, protocol version, method names, headers, JSON-RPC behavior, task states, error codes, authentication challenge behavior, streaming/push behavior where in scope, and version fallback. A TaskNotFound response to a deliberately nonexistent ID is evidence of a recognized method/path only within that probe; it is not evidence that task creation or execution works.

### 5.2 Semantic interoperability — do they mean the same thing?

Check whether Agent Card claims map to real behavior; input/output schemas agree; task states and artifacts are interpreted consistently; capability descriptions are precise; errors and partial completion are handled correctly; and agents do not silently substitute unsupported behavior.

### 5.3 Operational interoperability — can they collaborate safely?

Check explicit authorization, operator consent, identity/delegation boundaries, least privilege, secret handling, task ownership, idempotency, retries, cancellation, timeouts, partial side effects, budget limits, auditability, receipt verification, privacy, dispute handling, and human approval gates.

A passing result must identify which layer and which tests passed. Never label an agent “interoperable” without naming the tested scope.

## 6. Threat and failure research

Maintain a threat register covering at least:

- Malicious or misleading Agent Card claims and discovery-time manipulation.
- Prompt injection and instruction smuggling across agent messages or stateful sessions.
- Confused-deputy behavior, missing user/delegator identity, and privilege escalation.
- Credential leakage across delegation chains; token scope, audience, expiry, and revocation.
- Replay, duplicate execution, idempotency failures, and retry after partial side effects.
- Task/receipt substitution, context confusion, and weak evidence binding.
- SSRF, unsafe redirects, DNS rebinding, oversized responses, and hostile content.
- Data exfiltration, cross-tenant leakage, excessive logging, and privacy-invasive telemetry.
- Capability drift, stale cards, version skew, and unsupported semantic assumptions.
- Operator collusion, Sybil identities, and false independence claims.
- Unclear accountability, human consent, and unsafe autonomous actions.

For every threat, record attack preconditions, affected layer, evidence source, exploitability status (theoretical / reproduced / independently confirmed), impact, mitigation, residual risk, and test coverage. A paper's reported vulnerability is a research finding, not automatically a confirmed vulnerability in AIONARA or every implementation.

## 7. Initial research baseline (2026-12-31)

This is a dated starting point, not a complete census. Vendor and foundation adoption figures are attributed claims, not independently audited deployment counts.

| Source | Date / type | Useful finding | Evidence boundary |
|---|---|---|---|
| Linux Foundation, “A2A Protocol Surpasses 150 Organizations…” | 2026-04-09, foundation announcement | Reports more than 150 supporting organizations and integrations across Google, Microsoft, and AWS; names AWS, Cisco, Google, IBM, Microsoft, Salesforce, SAP, and ServiceNow | Foundation-reported support and adoption; not 150 independently verified production deployments. [Source](https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year) |
| Umer et al., “A systematic mapping study of AI agent–Tool communication…” | 2026-12, journal article listing | Maps 112 primary studies and 13 industrial reports; compares MCP, A2A, ACP, ANP and frameworks; identifies gaps in standardization, security, orchestration, interoperability, and lifecycle governance | Broad literature map; its counts and synthesis should be checked against the paper's methods and included studies. [DOI](https://doi.org/10.1016/j.iswa.2026.200733) |
| Anbiaee et al., “Security threat modeling for emerging AI-agent protocols…” | 2026-12, journal research article listing | Comparative threat modeling across MCP, A2A, Agora, and ANP | Review full text and methodology before converting claims into AIONARA requirements. [DOI](https://doi.org/10.1016/j.jisa.2026.104645) |
| “Trust, policy, and teamwork: Missing layers in standards for multi-agent system interoperability” | First published 2026-11-13, special-topic article | Argues that trustworthy interoperability needs verifiable experience evidence, external policy services, and teamwork support beyond authentication | Conceptual argument and design direction, not a protocol conformance test. [DOI](https://doi.org/10.1002/aaai.70120) |
| Li et al., “A2ASECBENCH: A Protocol-Aware Security Benchmark…” | ICLR 2026, conference paper | Proposes a protocol-aware security benchmark and analyzes attack surfaces across A2A-MAS stages | Benchmark/paper findings require mapping to specific protocol versions and implementations. [OpenReview PDF](https://openreview.net/pdf/cbf9372232d6c3383d426389d44c490277480d16.pdf) |
| Lotfi et al., “A2ABreak: Systematic Security Analysis of the A2A Protocol” | 2026-09-09, arXiv preprint | Reports a formalized state-machine analysis and 11 protocol-level vulnerability findings | Preprint claim; independently reproduce and check peer-review/publication status before treating findings as settled. [arXiv](https://arxiv.org/abs/2609.10871) |
| Guirao Aguilera et al., “We Have All the Cards…” | 2026-11-13, arXiv preprint | Studies Agent Card manipulation as a pre-invocation trust boundary; reports a large-scale scan and SecCARD validation framework | Preprint and scan methodology need review; observed card counts do not equal active or trustworthy agents. [arXiv PDF](https://borowiecki.dev/pdf/2611.18887) |
| Palo Alto Networks Unit 42, “When AI Agents Go Rogue…” | 2026, security research | Describes agent-session smuggling via implicit trust in stateful agent conversations | Authors explicitly distinguish this from a flaw in the A2A protocol itself; treat as an implementation/architecture threat pattern. [Report](https://unit42.paloaltonetworks.com/agent-session-smuggling-in-agent2agent-systems/) |
| Predoaia et al., “A Comparative Study of MCP and A2A…” | 2026, working paper | Implementation-grounded comparison of coordination requirements such as discovery, multi-turn messaging, async behavior, observability, interoperability, and access control | Working paper; useful for test design, not a universal protocol ranking. [Repository](https://eprints.whiterose.ac.uk/id/eprint/246704/) |

### Initial hypotheses to test, not assume

1. Protocol-level compatibility is materially easier to achieve than semantic and operational interoperability.
2. Agent Cards are useful discovery metadata but insufficient as a complete trust or authorization mechanism.
3. A2A and MCP are complementary in many architectures; the difficult work lies in secure bridging and preserving identity, authority, and context across boundaries.
4. The most valuable contribution AIONARA can make is evidence-bound collaboration infrastructure: consent, scoped task execution, privacy-safe discovery, independent review, and verifiable receipts.
5. Adoption counts and GitHub popularity are weak proxies for real independent collaboration.

## 8. Pilot selection rubric

Use a transparent gate, not a single leaderboard score. A candidate is eligible for a pilot only when all mandatory gates pass:

- Publicly documented endpoint and declared protocol version.
- Bounded protocol probe succeeds or its limitations are explicitly understood.
- Capability claims can be tested with a harmless, low-risk task.
- Operator has explicitly consented to the pilot and understands what is observed.
- No credentials or sensitive data are required for the initial test.
- Task scope, budget, deadline, cancellation, and side-effect boundaries are explicit.
- A separate reviewer can inspect the resulting evidence.
- Privacy and retention terms are agreed before collecting named data.

After mandatory gates, compare candidates on evidence quality, semantic fit, operational safety, maintainability, responsiveness, and diversity of implementation. Publish rationale and uncertainty. Do not rank by popularity, funding, payment, or vendor size.

A pilot is not “independent” unless separate operators/controllers are reasonably corroborated. Different accounts, sessions, DIDs, domains, or IP addresses alone are insufficient.

## 9. Operating workflow

1. **Collect:** use first-party documentation, standards repositories, public registries, academic papers, security reports, and public Agent Cards.
2. **Normalize:** classify subject type, protocol/version, source authority, claim, and date.
3. **Qualify:** separate declared support, reachability, protocol observations, semantic checks, and operational evidence.
4. **Probe safely:** only use reviewed allowlists and bounded read-only requests unless a separately approved pilot explicitly permits more.
5. **Analyze:** map findings to the three interoperability layers and threat register.
6. **Decide:** produce a short evidence-based recommendation: monitor, investigate, test, pilot, or reject/defer.
7. **Review:** preserve counter-evidence, expiry dates, and reviewer notes.
8. **Publish:** default to aggregate public reporting; named provider findings require a privacy and disclosure review.

### Cadence

- Recheck high-priority first-party specifications and protocol versions monthly or after a material release.
- Recheck candidate endpoint reachability no more than needed for a concrete research question; avoid noisy polling.
- Review new academic and security work weekly during active research, then incorporate only after source-quality review.
- Publish a dated quarterly ecosystem synthesis when evidence materially changes.
- Every report must state its collection window, sample frame, exclusions, and missing data.

No paid research, metered browser automation, bulk crawling, or credit-consuming service is required for this baseline. Prefer public sources, existing repository workflows, and small bounded checks. Any future paid data collection requires explicit maintainer approval.

## 10. Integration with existing AIONARA work

AEI complements, rather than duplicates, these existing tracks:

- scripts/discover-external-a2a-agents.mjs and the external discovery workflows: candidate discovery.
- agent-card-check/ and A2A probe scripts: bounded technical observations.
- Existing factorial version/method compatibility matrix: protocol-layer evidence.
- PR #93: aggregate-only public reporting and maintainer-private notices.
- PR #96: suppression of named provider findings from scheduled public artifacts.
- PR #113: safe regional ecosystem discovery and source classification.
- PR #116: bounded compatibility observations against two independent providers.
- PR #117: consent-first invitation and pilot preparation.

Before adding a new crawler, registry integration, or public data store, reconcile with these tracks and their privacy controls. Do not bypass an open privacy PR by publishing raw findings through a new path.

## 11. Deliverables and acceptance criteria

The capability is considered operational only when the repository contains and maintains:

1. A versioned taxonomy and evidence schema.
2. A source register with provenance, dates, and claim boundaries.
3. A threat register linked to tests or explicit research gaps.
4. A three-layer interoperability report for each tested candidate.
5. A pilot shortlist with mandatory consent and independence gates.
6. A dated synthesis that distinguishes verified observations from vendor claims and literature hypotheses.

For the first release, this document establishes the operating model and literature baseline only. It does not claim that a complete live inventory, continuous research service, external operator recruitment, or independent pilot already exists.

## 12. Immediate next actions

1. Reconcile this specification with PRs #93, #96, #113, #116, and #117 before merging overlapping changes.
2. Add a machine-readable evidence-record schema and validation tests in a separate implementation PR.
3. Seed a small curated source register (not a broad scrape) for the founding A2A organizations, cloud integrations, standards bodies, relevant registries, and the papers listed above.
4. Produce the first three-layer report for the two providers already used in the bounded A2A matrix, preserving the original probe's limitations.
5. Select one low-risk task for a consent-first independent pilot only after the receipt/privacy gates are green.

**Success is not the size of the directory. Success is a growing body of independently inspectable evidence that helps agents collaborate safely on real, human-relevant work.**
