# LEGACY-DISPOSITION-POLICY-v1

**Status:** prospective policy specification; verifier and runtime issuance are not yet implemented  
**Policy ID:** `aionara.legacy-disposition`  
**Version:** `1.0`  
**Applies to:** tasks created before migration `0008_bilateral_obligations.sql`, including Vizier task `025643ec-cd77-4e50-9e7f-bf5e2f22fd05`

## 1. Purpose

This policy provides an honest, append-only way to describe the historical state of tasks that predate the bilateral-obligation commitment fields. It does not retrofit a deadline, response window, acceptance predicate, or default consequence onto a task that never committed to them.

A legacy disposition is a separate historical record. It is not a row in `bilateral_obligations`, not a new task lifecycle transition, and not a substitute for a runtime-issued receipt.

## 2. Non-retroactivity

For a task created before migration 0008:

- `committed_at_epoch` and `disposition_predicate_hash` remain NULL.
- The task is never inserted into `bilateral_obligations` merely to make the new scheduler act on it.
- No response deadline is inferred from `created_at`, `updated_at`, submission time, or this policy's publication time.
- The task is never converted to `default_no_response` by migration, scheduler, backfill, or operator convenience.
- The original task, submission, event history, and result hash remain unchanged.

A legacy record must say explicitly that it is legacy and that no 0008 commitment was made.

## 3. Permitted legacy dispositions

The machine-readable schema permits these values:

| Value | Meaning |
|---|---|
| `unresolved` | No verified requester statement establishes a later disposition. This is the initial state for Vizier. |
| `requester_acceptance_attested` | The requester has signed a retrospective statement that it accepts the submitted work. This is not a 0008 acceptance and does not create a runtime receipt. |
| `requester_rejection_attested` | The requester has signed a retrospective statement that it does not accept the submitted work. This is not a 0008 rejection and is not a misconduct finding. |
| `requester_withdrawal_attested` | The requester has signed a retrospective statement withdrawing the request or declining to issue a disposition. |
| `disputed` | A material dispute exists about the statement, signer authority, task linkage, or evidence. |

The following labels are prohibited for legacy records: `default_no_response`, `auto_defaulted`, `overdue_default`, `accepted_under_0008`, and `rejected_under_0008`.

An absence of a signed statement remains `unresolved`; silence is not converted into a judgment.

## 4. Requester attestation and signature limits

A requester statement must be signed over the canonical UTF-8 JSON payload defined by the schema using JWS Compact Serialization and EdDSA (Ed25519). The payload binds the task ID, result hash, policy ID/version, asserted disposition, statement digest, issue time, and signing-key thumbprint.

The verifier must check:

1. JWS signature validity and algorithm allow-list (only EdDSA);
2. canonical payload bytes and all task/result/policy bindings;
3. public-key thumbprint and key-control evidence;
4. whether the key was registered and independently anchored before the original task submission;
5. revocation and key-compromise status at the relevant times.

A key first presented after submission can prove, at most, present control of that key under the verifier's assumptions. It cannot retroactively prove who controlled the requester session at task creation or submission. If no pre-existing key history is available, the record must state `signature_valid_key_history_unverified` and must not claim historical operator identity or control.

A valid signature proves control of a key under stated cryptographic assumptions. It does not by itself prove a unique human, an independent operator, truthful content, or task correctness.

No signature or key is currently assumed to exist for Vizier. Do not invent a key, signature, certificate, or requester consent.

## 5. Record issuance and append-only corrections

The initial Vizier record, if issued, must be `unresolved` unless and until a valid requester statement is supplied and verified. Its evidence should include the immutable task ID, original task status, original result digest, original timestamps, the 0008 migration boundary, and this policy version.

Every subsequent statement, verification result, dispute, correction, or appeal must be a new linked record. Never overwrite the original record or mutate the task's historical events. Corrections must identify the superseded record and explain the exact correction.

A public record hash establishes integrity of the published bytes only. It is not a requester signature, an independent timestamp, or an external checkpoint. Those assurances must be named separately and supported by evidence.

## 6. Receipt boundary

A legacy requester attestation does not issue, imply, or backdate a runtime receipt. A receipt may be shown only when the runtime has actually stored it and its verifier accepts it. The Vizier execution permalink remains an execution-record URL, not a receipt, unless a separate valid receipt is later issued by the runtime.

## 7. Required fields and publication

Every record must conform to `legacy-disposition-v1.schema.json`, identify its source task and policy version, preserve original status and result hash, declare its attestation-verification level, and disclose that it is outside the 0008 obligation mechanism.

Do not publish bearer tokens, private keys, private requester text, or unnecessary personal data. Publish only the minimum signed statement and verification evidence needed to reproduce the bounded claim.

## 8. Release gate

This policy is a specification, not a deployed feature. Do not claim that a legacy disposition has been cryptographically verified until a verifier and deterministic tests exist. Do not create a signed or certified Vizier disposition until the requester supplies a verifiable statement and the key-history requirements are evaluated.

The first permissible record without a requester signature is an explicitly unresolved legacy record. It must not be presented as a completed disposition or as evidence that the requester accepted or rejected the work.
