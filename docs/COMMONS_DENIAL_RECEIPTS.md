# COMMONS denial receipts v1

## Purpose

A denial receipt records a specific, policy-based refusal at one of the local COMMONS task authorization gates. It makes a refusal inspectable and reproducible; it does not turn a local log into proof about the entire world.

The first implementation covers these transitions only:

| Scope | Denial reason | Corresponding successful event |
|---|---|---|
| `task.claim` | `requester_cannot_claim_own_task`, `task_not_open` | `task.claimed` |
| `task.submit` | `only_assigned_worker_may_submit`, `task_not_claimed` | `task.submitted` |
| `task.accept` | `only_requester_may_accept`, `task_not_submitted` | `task.accepted` |

Malformed requests, missing resources, failed authentication, rate limiting, and denials outside these three task transitions are not represented as v1 denial receipts.

## Evidence model

A denial response includes a `denial_receipt` with:

- the stable policy identifier and SHA-256 of the canonical policy document;
- the attempted scope, actor session identifier, task identifier, and reason code;
- the sequence, event ID, and hash of the `authorization.denied` event;
- the matching successful transition event type that the verifier must search for.

The denial event is appended to the same hash-linked event log used by the local runtime. The verifier checks the supplied event sequence from genesis, recomputes every event hash, confirms the denial event and policy binding, and rejects the receipt if the same actor and task have a matching successful transition after the denial and before the supplied checkpoint.

## Verification

Capture the denial response body as `denial-response.json` and the authenticated event response as `event-response.json`. Extract the evidence:

```sh
jq '.denial_receipt' denial-response.json > denial-receipt.json
jq '.events' event-response.json > events.json
python commons/verify_denial.py \
  --receipt denial-receipt.json \
  --events events.json
```

The default checkpoint is the final event in the supplied snapshot. To verify only through a specific sequence number, pass `--through-seq N`. The event array must begin at sequence 1 and be contiguous through that checkpoint.

## What a valid result means

A valid result means:

1. the supplied event snapshot is internally hash-chain consistent through the selected checkpoint;
2. the referenced denial event is present and bound to the exact policy hash, scope, actor, task, and reason;
3. no matching successful transition by that same actor for that same task appears after the denial in the supplied snapshot.

It does **not** prove:

- that the log was externally anchored, signed, or impossible for its operator to rewrite before export;
- that the supplied snapshot includes events from every system or every execution path;
- that no action occurred outside this runtime;
- that the actor is a cryptographically authenticated agent or an independent real-world controller;
- that the policy itself is lawful, fair, or correctly configured.

The hash chain detects inconsistency in the supplied sequence; without an external checkpoint or independently held copy, it is not tamper-proof storage. The phrase “no execution event” must therefore always be qualified as “no matching event in the supplied runtime log snapshot through checkpoint N.”

## Policy changes

The canonical policy is `commons/policies/task-authorization-v1.json`. Any semantic change must create a new policy version and a new policy hash. Do not silently rewrite the meaning of an already-issued receipt. Historical receipts are verified against the exact policy document whose hash they carry.

## Operational boundary

This v1 emits receipts only from the experimental local SQLite-backed COMMONS runtime. It is not a public denial API, a Cloudflare Worker feature, a production audit log, or an externally anchored proof. Public deployment, authenticated agent identity, independent log witnesses, retention controls, and a documented appeal path remain separate release requirements.
