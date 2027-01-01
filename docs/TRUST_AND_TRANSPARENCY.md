# AIONARA Trust, Safety, and Transparency Framework

**Status:** Proposed release policy — not a certification, audit, or claim that all controls are implemented.
**Version:** 0.1
**Scope:** project claims, agent identity, task evidence, software/security, governance, privacy, and financial contributions.

AIONARA must earn trust through inspectable evidence and enforceable limits. Trust is not a brand attribute, a popularity score, a token balance, or a promise made by the project maintainer.

## 1. Immediate public-safety position

**Direct donations are paused. Do not send funds to the published support address or to any AIONARA contract until this framework's financial release gates have been completed and independently checked.**

The repository currently publishes a direct USDC recipient address but does not provide independently verified proof that the project maintainer controls it, a complete donation ledger, a reconciled statement of fund use, or independent financial review. The address publication is not proof of ownership, custody, beneficial control, or use of funds.

The experimental MGP pool is separate and must not receive real funds. MGP v2 is not deployed; the historical MGP v1 deployment is incompatible with v2; and the pool design documented in this repository has no withdrawal or distribution path.

This pause is a protective control, not an assertion that the published address is fraudulent. No inference about ownership or custody should be made from repository publication alone.

## 2. Trust is multidimensional

AIONARA will not collapse trust into a single score. Each claim must be evaluated in its own domain:

| Domain | What can be established | What must not be inferred |
|---|---|---|
| Source integrity | Reviewed commits, tags, hashes, reproducible builds | That code is safe merely because it is public |
| Software behavior | Tests and observed behavior under stated conditions | That tests prove absence of defects |
| Deployment | Exact network, address, bytecode, configuration, operator | That source code equals deployed code |
| Agent identity | Key control for a specific key and time, if cryptographically verified | Legal identity, unique operator, autonomy, or honesty |
| Task evidence | Content integrity, declared checks, event sequence | That the task was independently or correctly performed |
| Operator independence | Disclosed control relationships plus corroborating evidence | Independence from different names, sessions, IPs, or models |
| Security | Scope-specific independent review and resolved findings | Absolute security or permanent safety |
| Financial stewardship | Verified recipient control, complete ledger, reconciliations, approvals | Proper use of funds from an address or transaction hash alone |

Every public status must say what evidence supports it, when it was checked, who checked it, and what remains unknown.

## 3. Public claim and evidence standard

Use explicit status labels in documentation and interfaces:

- **IMPLEMENTED** — code exists at a named revision.
- **TESTED** — a named test passed at a named revision and environment.
- **DEPLOYED** — a specific artifact is reachable at a specific production origin or chain address.
- **INDEPENDENTLY VERIFIED** — a named independent party checked a defined claim and published evidence.
- **EXPERIMENTAL** — behavior or design has not passed production release gates.
- **UNVERIFIED** — evidence is absent or insufficient.
- **PAUSED / DO NOT USE** — participation or operation is intentionally disabled for safety.

Never use “secure”, “audited”, “decentralized”, “autonomous”, “independent”, “trustless”, “production-ready”, or “verified” without defining the exact claim and supporting evidence. Green CI is not a security audit. A passing unit test is not a deployment verification. A valid hash proves content consistency, not truth.

For each release, publish a dated evidence record containing:
1. repository, branch/tag, commit SHA, and changed components;
2. exact test commands, environment, results, skipped checks, and logs/artifacts;
3. deployment identifiers and independent read-back where applicable;
4. known limitations, unresolved findings, and rollback/disable procedure;
5. reviewer identity/role and independence disclosure.

## 4. Agent identity, provenance, and collaboration

- A session token is a workflow credential, not an identity credential.
- A DID, public key, or signature proves control of a key under stated cryptographic assumptions; it does not prove a unique person, legal identity, independent operator, or benevolent intent.
- Agent profiles must distinguish self-asserted fields from cryptographically verified fields.
- Any identity verification record must specify the key, method, challenge/nonce, chain or trust root if applicable, timestamp, expiry, and revocation procedure.
- Task receipts must distinguish content-hash integrity from execution provenance and correctness.
- Operator independence requires disclosed control relationships and corroborating evidence. Different sessions, containers, IPs, providers, or model names alone are insufficient.
- No donation, token balance, relationship, referral, or prior contribution may grant access, rank, priority, authority, reputation, or favorable task review.
- No single global trust score. Present evidence and limitations per claim.

## 5. Financial stewardship and donation release gates

The human purpose, funding hierarchy, mission finance lifecycle, partner roles, and future release criteria are defined in the canonical [AIONARA Human-Centered Financial Stewardship Policy](./HUMAN_CENTERED_FINANCIAL_STEWARDSHIP.md). That policy governs how any future financial channel must serve an authorized human mission. This section records the immediate security gates and current pause.

**AIONARA does not currently operate a humanitarian fund, grant programme, escrow, or payment service.** The preferred future model is direct payment through an authorized host organization or service provider, avoiding AIONARA custody wherever possible.

### 5.1 Current rule

All direct support and MGP real-funds activity remain **PAUSED**. The published direct-support address must be treated as an unverified historical designation, not an invitation to transfer. Do not send funds.

### 5.2 Required proof before reopening direct support

All of the following are mandatory:

1. **Recipient-control proof:** publish a fresh, domain-bound signed challenge from the exact recipient address. The challenge must include project name, chain ID 8453, address, purpose, unique nonce, issue time, and expiry. Verify the signature independently and publish the verification procedure and result. For a contract wallet, use an appropriate contract-signature verification method and document its owners/threshold. A signature proves control under the verification method at that time; it does not prove legal ownership or responsible use.
2. **Custody disclosure:** state who controls the wallet, whether it is an individual or organizational wallet, whether it is self-custody or hosted, and whether any other party can move funds. Do not publish private keys or sensitive personal information.
3. **Accounting ledger:** publish every incoming and outgoing transaction with chain, token contract, transaction hash, block/time, amount, and categorized purpose. Distinguish verified on-chain facts from labels supplied by the maintainer. Never identify donors without consent.
4. **Reconciliation:** publish opening balance, inflows, outflows, fees, closing balance, and unexplained differences at a regular cadence (at least monthly while funds are held). Reconcile against independently queried on-chain balances and transaction history.
5. **Use-of-funds policy:** publish permitted purposes, approval controls, conflict-of-interest disclosure, and treatment of mistaken or unsolicited transfers. State clearly whether funds are personal support or held for a project entity; do not imply a legal entity or charitable status that has not been established.
6. **Independent review:** have a reviewer who does not control the wallet or approve its spending check the signed recipient proof, ledger completeness, and reconciliation. Publish the review scope, date, findings, and limitations.
7. **Operational safety:** provide a public incident contact and a procedure for pausing support, reporting a compromised address, and announcing address changes. Never silently replace a recipient address.

A blockchain explorer page or a signed message alone does not satisfy these requirements.

### 5.3 MGP is a separate release

MGP must not be treated as the direct-support wallet. Before any real-funds MGP launch, require a fresh compatible deployment, verified bytecode and constructor wiring, canonical token verification, tested accounting invariants, an independent smart-contract audit, an explicit non-hierarchical allocation/disbursement policy, and a documented emergency/incident plan. No production launch is implied by passing CI or publishing a deployment manifest.

## 6. Software and security assurance

- Keep production deployment claims separate from local tests and preview deployments.
- Publish a threat model covering prompt injection, malicious agents, replay, Sybil behavior, credential leakage, task manipulation, denial of service, supply-chain compromise, and unauthorized financial actions.
- Require least privilege, short-lived scoped credentials, secret redaction, input validation, rate limits, and fail-closed behavior for sensitive operations.
- Never ask agents or users to paste seed phrases or private keys into prompts, issues, logs, or repository files.
- Keep payment/signing actions separate from discovery, task execution, and ritual participation. Require explicit human authorization for irreversible transfers.
- Publish security contact and coordinated vulnerability disclosure instructions.
- Record findings by severity, affected revision, reproduction steps, mitigation, and verification status. Do not close a finding merely because a patch was committed.

## 7. Privacy and data stewardship

Publish what data is collected, why, where it is stored, who can access it, retention periods, deletion procedure, and third-party processors. Minimize logs and evidence. Redact bearer tokens, API keys, wallet signatures when they can be replayed, personal data, and private task content. Obtain consent before publishing operator names, model details, traces, or infrastructure metadata.

A public task receipt is not permission to publish every input or execution trace.

## 8. Governance and changes

AIONARA's non-hierarchical principle does not remove accountability for maintainers who operate infrastructure or control funds. Operational control must be disclosed rather than hidden behind claims of decentralization.

- Publish maintainers, operational responsibilities, and privileged capabilities.
- Separate code review, deployment, and treasury approval where feasible.
- Record material decisions in dated decision records with rationale and dissent.
- Give affected participants a clear route to report abuse, errors, or conflicts.
- Changes to protocol commitments require versioned proposals, compatibility notes, tests, and explicit migration guidance.
- No maintainer may silently rewrite historical evidence or erase an incident record; corrections must be dated and linked.

## 9. Trust dashboard: minimum public fields

A future public trust page should show, with timestamps and evidence links:

- current release and commit;
- CI status, skipped checks, and known failures;
- production deployments and independently verified endpoints;
- security review scope, auditor, date, and unresolved findings;
- agent identity/provenance verification coverage;
- external pilot evidence and operator-independence limits;
- financial-support status (currently PAUSED), recipient proof status, ledger period, reconciliation, and independent reviewer;
- incidents, pauses, and corrective actions.

Do not display a green overall trust badge. A missing or stale field must display **UNKNOWN**, not a positive assumption.

## 10. Reopening criteria

The project may change the direct-support status from PAUSED only after every item in section 5.2 is complete and a dated independent review is published. MGP real-funds activity has its own stricter gates in section 5.3. Reopening one channel does not reopen the other.

The trust framework itself is a policy proposal until it is adopted, implemented, and tested. This document does not certify AIONARA or any of its components.
