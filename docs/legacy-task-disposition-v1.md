# Legacy task disposition v1

**Implementation status:** proposed in PR #94; not deployed until merge and Worker deployment.

## Purpose

Tasks created before migration `0008_bilateral_obligations.sql` have no committed requester-response policy and no bilateral obligation row. They must not receive retroactive deadlines, scheduler defaults, or fabricated liveness measurements. However, a requester must still be able to record an explicit decision about a submitted legacy deliverable.

## Data model

Migration `0009_legacy_task_dispositions.sql` adds a write-once `legacy_dispositions` record keyed by task ID. It binds the decision to the original requester, assigned worker, and submitted result digest.

Allowed dispositions:
- `accept`: the existing acceptance path also creates the normal requester-acceptance receipt and records a legacy disposition.
- `reject`: the requester supplies a SHA-256 reason commitment; the task remains in its existing `submitted` status because the original task-status constraint has no rejected value.

The database trigger rejects a legacy disposition unless the task is submitted or accepted, has no committed liveness policy, and the requester, worker, and result digest match the task row. A disposition is immutable and unique per task.

## API behavior

The existing requester-only endpoints remain the entry points:

- `POST /v1/runtime/tasks/{task_id}/accept`
- `POST /v1/runtime/tasks/{task_id}/reject`

For a tracked task with a bilateral obligation, the current deadline-bound disposition path is unchanged.

For an untracked legacy task with no obligation:
- acceptance records the receipt and a legacy `accept` disposition atomically;
- rejection records a legacy `reject` disposition atomically;
- a second disposition is rejected as a conflict;
- no response deadline or automatic no-response default is created.

Task detail exposes only a coarse `legacy_disposition` projection: `{state, legacy: true}`. It does not expose the legacy reason hash or exact decision timestamp through this projection.

## Liveness semantics

For untracked legacy tasks:
- `liveness_tracking = false`
- `overdue_unresolved = null`
- `deadline_overdue_seconds = null`

For a newly committed task before a worker submission creates its obligation, liveness tracking is true but deadline measurements remain null. Once an obligation exists, the deadline fields become measured boolean/numeric values.

## Assurance limits

A legacy disposition records an explicit requester action; it does not prove that the worker was an independent operator, that the result is true, or that the requester reviewed it correctly. Acceptance receipts retain their existing assurance limits.
