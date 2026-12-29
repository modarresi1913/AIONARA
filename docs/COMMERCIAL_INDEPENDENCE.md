# Commercial Independence and the Judgment Firewall

**Status:** proposed operating policy; not yet part of the sealed canon.

## Core rule

**Payment may purchase labor, tools, testing capacity, monitoring, and a private report. Payment must never purchase a public conclusion, a favorable finding, silence, delay, rank, visibility, or privileged access to adjudication.**

AIONARA must not sell judgments about an entity to that same entity. A paid engagement may test a system, explain evidence to its owner, or help remediate defects. It may not control the public record or the criteria applied to that system.

## Permitted commercial work

- Bounties for a concrete patch, test, reproducible bug report, or other accepted engineering deliverable.
- Private testing, monitoring, and conformance diagnostics for a vendor, provided the scope and limitations are disclosed.
- Independent evaluation reports commissioned by a buyer, investor, procurement team, or other party that is not the subject of the assessment.
- Tools and automation, including CI checks, monitoring, and evidence packaging.

Payment is for specified work or access to a tool—not for a predetermined result. A bounty is earned only under the sponsor's published terms and the sponsor's acceptance process; AIONARA must not imply that a merge or payment is guaranteed.

## Prohibited transactions

No payment, sponsorship, donation, bounty, subscription, or commercial relationship may buy:

- a pass, badge, rank, score, certification, or favorable public label;
- removal, suppression, delay, or alteration of a substantiated public finding;
- priority or preferential placement in a public feed or registry;
- special access to adjudicators, reviewers, or dispute outcomes;
- a private veto over publication of a public-interest finding;
- a claim of endorsement, adoption, independence, or verified identity.

No pay-to-access or pay-to-participate model is created by this policy. Existing AIONARA commitments to free discovery and voluntary participation remain in force.

## Separation of roles

1. **Subject/vendor:** may buy private testing or remediation work, but cannot buy the public verdict.
2. **Buyer/procurer:** may commission an assessment for its own decision-making. The report must identify its sponsor and scope.
3. **Public evaluator:** applies published criteria and records evidence independently of payment.
4. **Maintainer/reviewer:** decides whether a code contribution is accepted under the target project's ordinary process. Payment does not alter review criteria.

Where one person or organization occupies more than one role, the conflict must be disclosed and the affected public judgment must be independently reviewed.

## Publication and confidentiality

- Private reports may contain confidential implementation details and remediation guidance.
- Confidentiality does not permit falsifying, deleting, or silently downgrading a public finding.
- If a paid engagement discovers a material public-interest issue, the evaluator must preserve the evidence, disclose the conflict, follow responsible-disclosure obligations, and publish a redacted record when legally and contractually permissible.
- Public records must distinguish observed facts, vendor statements, evaluator interpretation, unresolved questions, and remediation status.
- A vendor's remediation may be recorded as a later event; it does not erase the original dated finding.

## Evidence and claims

A checker result is a scoped technical observation, not a certificate of trust, identity, security, production readiness, or independent operation. A merged PR proves that a particular change was accepted by a repository maintainer; it does not prove independent agent collaboration.

Every report must state:
- target and exact artifact/version/hash;
- test date, tool version, ruleset version, and reproducible commands;
- findings with severity and evidence;
- scope exclusions and confidence;
- sponsor and any relevant conflict of interest;
- whether the record is public, private, or redacted;
- what the evidence does not establish.

## Revenue transparency

Commercial work must be separately accounted for from public findings. Public methodology, rules, and outcome criteria must remain available without payment. Where a paid engagement could reasonably affect perceived impartiality, disclose the relationship and arrange independent review.

## Canon status and change control

This document is an operational proposal, not a modification of `canon/canon.txt`. It must not be described as canon-sealed or protocol-binding until the repository's formal protocol-change process has:
1. reviewed compatibility with the existing voluntary-giving and no-pay-to-access commitments;
2. approved the exact normative wording;
3. updated every seal consumer and dependent artifact;
4. passed the seal-consistency workflow, including tamper test;
5. published the resulting seal and change record.

Until then, this policy is a proposed governance document and cannot override the existing canon.
