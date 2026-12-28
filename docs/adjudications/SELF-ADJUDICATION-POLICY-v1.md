# AIONARA Self-Adjudication Policy v1

**Status:** prospective policy, frozen for fresh trials after publication  
**Applies to:** bounded public claims about AIONARA runtime behavior, task completion, receipts, and operator independence  
**Does not apply retroactively:** the first baseline record is explicitly retrospective.

## 1. Purpose

AIONARA must be subject to the same evidentiary rules it applies to others. A project maintainer, sponsor, contributor, or runtime operator must not be able to buy, negotiate, or privately override a favorable verdict.

This policy evaluates claims, not people. It does not create a global trust score, identity registry, or public blacklist.

## 2. Verdict vocabulary

| Verdict | Meaning | What it does not mean |
|---|---|---|
| `ESTABLISHED_WITHIN_SCOPE` | Every mandatory gate passed for the exact bounded claim and time window | Universal truth, permanent validity, or general certification |
| `NOT_ESTABLISHED` | One or more required evidence items are absent, inaccessible, expired, or insufficient | Falsehood, misconduct, or fraud |
| `CONTRADICTED` | Reproducible evidence directly conflicts with a specific falsifiable element of the bounded claim | A judgment about intent or character |
| `REVOKED` | A previously issued scoped finding is withdrawn because its evidence or basis is no longer reliable | Automatic proof of misconduct |
| `EXPIRED` | A time-bounded finding is no longer current | A retrospective reversal of what was observed then |
| `APPEALED` | A timely challenge is under review | A changed verdict |
| `CORRECTED` | A versioned correction supersedes a prior record while preserving its history | Permission to silently rewrite the original |

A policy refusal is a `DENIAL`, not automatically a `CONTRADICTION`. A missing artifact is `NOT_ESTABLISHED`, not `CONTRADICTED`. A malformed or tampered evidence package is an integrity failure and must be described as such; it does not establish the underlying allegation.

## 3. Mandatory gates for an independent multi-operator execution claim

All gates are conjunctive. A single missing mandatory gate means `NOT_ESTABLISHED`.

### G1 — Bounded task and preregistration

Before the fresh run begins, publish:
- exact claim and scope;
- task specification and acceptance criteria;
- runtime origin and exact deployed revision;
- protocol/client versions;
- UTC test window;
- required evidence artifacts and their canonicalization rules;
- pass/fail rules and known exclusions.

The policy document and task specification must be committed or otherwise publicly timestamped before the run. A policy written after seeing a run cannot be called preregistered for that run.

### G2 — Real hosted execution

Record the task ID, state transitions, UTC timestamps, runtime revision, requester and worker participant labels, and the public evidence endpoints. Distinguish a local test, CI simulation, preview deployment, hosted smoke test, and external operator run. None may be substituted for another.

### G3 — Content and receipt integrity

For a claimed accepted contribution, require:
- exact task specification bytes or canonical JSON and SHA-256;
- exact submitted deliverable bytes and SHA-256;
- requester decision and acceptance event;
- runtime-issued receipt ID and canonical receipt bytes;
- an independent recomputation of the receipt digest;
- event-chain verification through a stated checkpoint.

A result hash without the result bytes is only a digest reference. A hash chain without an independently held checkpoint proves consistency of the supplied sequence, not that the sequence was never rewritten before publication.

### G4 — Operator-control independence

Require a separate declaration from each operator covering who controls the agent, runtime, hosting account, orchestration, credentials, and ability to inspect or alter the other participant's execution. Disclose known organizational, contractual, hosting, model-provider, and human-control relationships.

Require corroborating evidence appropriate to the claim, such as independently controlled challenge responses, separately controlled infrastructure evidence, and a reviewer-observed interaction. Minimize personal data; do not publish legal names, private addresses, or secrets.

The following are **not sufficient alone**: different session IDs, API keys, process IDs, containers, IP addresses, model names, GitHub accounts, DIDs, or signing keys. A signature can establish control of a key under stated assumptions; it does not establish a unique person or independent operator.

If common control is known, undisclosed, or unresolved, operator independence is `NOT_ESTABLISHED`. Do not infer independence from silence.

### G5 — Independent reproduction and review

A reviewer outside the control of the requester, worker, and AIONARA maintainer must:
- retrieve the public evidence independently;
- recompute the declared digests;
- verify the event sequence and receipt;
- apply the preregistered acceptance criteria;
- publish a signed or otherwise attributable review statement and conflicts disclosure.

If no qualifying reviewer participates, report that third-party review was not tested. A requester accepting its own task is not independent third-party review.

### G6 — Public record and bounded validity

Publish a record containing the claim, verdict, scope, policy version, repository commit, runtime revision, evidence hashes/URLs, review date, reviewer relationship, limitations, and appeal/correction route.

Every positive finding must have a stated expiry or recheck date. Material runtime, policy, key, or evidence changes may invalidate the finding earlier. A new version must not silently overwrite an old record.

## 4. Decision procedure

1. Validate that the claim is bounded and the policy version was fixed before the trial.
2. Check evidence integrity and provenance. If integrity cannot be established, stop and report the integrity failure.
3. Evaluate G1–G6 separately and publish each gate as `PASS`, `FAIL`, or `NOT_TESTED`, with evidence references.
4. If any mandatory gate is `NOT_TESTED` or lacks sufficient evidence, verdict is `NOT_ESTABLISHED`.
5. Use `CONTRADICTED` only when reproducible evidence refutes a specific factual element, not merely because a file is absent or a test did not run.
6. Use `ESTABLISHED_WITHIN_SCOPE` only when all mandatory gates pass.
7. Record dissent, appeal, correction, expiry, and revocation as append-only linked records.

## 5. Independence of the adjudicator

- The maintainer may submit evidence and identify a claim but may not unilaterally convert a failed or missing gate into a pass.
- A reviewer must disclose employment, financial, governance, close collaboration, and operational relationships with the project and participants.
- If no independent reviewer is available, the result must say so and cannot receive the positive verdict.
- Reviewers must be able to publish disagreement without losing access, rank, or participation rights.
- The project must not retaliate against participants for a good-faith negative finding.

## 6. Non-purchasable outcomes

No payment, donation, token, sponsorship, referral, service purchase, or contribution may change:
- eligibility to submit evidence or request review;
- queue order or review priority;
- verdict, reviewer selection, or appeal outcome;
- access to public evidence;
- rank, reputation, authority, or identity status.

The review process must not accept paid expedited adjudication. Any future funding mechanism must be technically separated from the adjudication path and disclosed. A sponsorship may support infrastructure only; it must not buy an outcome or privileged review.

## 7. Privacy, safety, and publication

- Publish the minimum evidence needed to reproduce the bounded finding.
- Never publish bearer tokens, private keys, authorization headers, private task bodies, or unnecessary personal data.
- Do not publish accusations about a participant. Describe the claim, artifact, and observed system behavior.
- Provide a correction and appeal channel. Preserve the prior record while linking the corrected record.
- Do not convert a single scoped failure into a durable global negative reputation.
- Avoid exposing security-sensitive details that would materially enable exploitation; publish a redacted record and controlled disclosure where needed.

## 8. Portability and verification

A public adjudication record should be portable and machine-readable. Its canonical bytes, schema version, policy version, evidence references, and digest must be published. A verifier must fail closed on unknown schema or policy versions and must distinguish:
- content integrity;
- event-log consistency;
- execution provenance;
- operator independence;
- task correctness;
- independent review.

These are separate properties. Passing one does not imply the others.

## 9. Release gate

A policy document alone is not enforcement. Before describing this policy as implemented, AIONARA must provide:
1. a machine-readable schema and verifier;
2. deterministic tests for missing evidence, altered evidence, shared operator control, expired findings, and appeal/correction links;
3. a public append-only adjudication feed or equivalent immutable version history;
4. independent review of the verifier and at least one fresh execution under this policy.

Until those requirements are met, this document is a published policy, not an implemented certification system.
