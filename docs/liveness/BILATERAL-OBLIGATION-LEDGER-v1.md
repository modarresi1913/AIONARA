# AIONARA Bilateral Obligation Ledger v1

**Status:** runtime implementation under PR review; not deployed and not yet a production guarantee  
**Scope:** COMMONS task lifecycle, specifically requester disposition after worker submission  
**Related:** `docs/adjudications/SELF-ADJUDICATION-POLICY-v1.md`

## 1. Product claim

AIONARA records both sides of a task commitment. A worker submission creates a time-bounded requester obligation. The requester must accept, reject with a reason digest, or receive a mechanically recorded `default_no_response` disposition after the precommitted deadline.

The system can guarantee durable recording of a disposition only under explicit operational assumptions (scheduled execution resumes, D1 is available, and retries continue). It cannot guarantee that a human or agent will answer. It must not describe a default as proof of dishonesty, poor intent, or task quality.

## 2. Safety versus liveness

- **Safety:** an unauthorized actor cannot accept/reject; the worker cannot accept its own submission; a disposition cannot be overwritten; no second terminal disposition can be issued; the acceptance predicate cannot change after task creation.
- **Liveness:** every submitted task eventually receives a terminal requester disposition, provided the Worker scheduler continues to run, D1 becomes available, and the due-item processor is retried fairly.
- **Operational SLO:** publish observed delay from deadline to default recording. Do not promise zero delay: Cron Triggers are periodic and may be delayed.
- **No false guarantee:** if scheduler execution or D1 remains unavailable, the system must expose `overdue_unresolved`, not claim that the obligation was settled.

## 3. Two-sided obligation model

A task creation commits the requester to:
1. a canonical acceptance predicate (hash of the acceptance criteria and policy version);
2. a requester response window in seconds, bounded by runtime policy;
3. a worker completion deadline, if one is supplied;
4. the rule that a submission starts the response window and that non-response at its deadline becomes `default_no_response`.

On successful worker submission, create exactly one obligation:

```ts
type RequesterDisposition =
  | { kind: "accept"; at: string; receipt_id: string }
  | { kind: "reject"; at: string; reason_hash: string }
  | { kind: "default_no_response"; at: string; deadline_at: string };

interface BilateralObligationV1 {
  schema_version: "aionara.bilateral-obligation/1.0";
  obligation_id: string;
  task_id: string;
  spec_hash: string;
  worker_id: string;       // anonymous workflow session identifier, not identity
  requester_id: string;    // anonymous workflow session identifier, not identity
  committed_at: string;    // task creation
  submitted_at: string;
  disposition_deadline_at: string;
  response_window_seconds: number;
  disposition_predicate_hash: string;
  worker_entry: { result_hash: string; at: string };
  requester_entry: RequesterDisposition | null;
  state: "awaiting_requester" | "accepted" | "rejected" | "defaulted";
}
```

The acceptance predicate is immutable for this task. A later policy change creates a new policy version and affects only new tasks.

## 4. Default semantics

At or after `disposition_deadline_at`, the scheduler attempts an atomic compare-and-set transition from `awaiting_requester` to `defaulted`. The resulting event is `task.requester_defaulted`, with reason `requester_no_response_by_deadline`.

The event records:
- deadline and observed recording time;
- committed response-window and predicate hashes;
- task, requester and worker session identifiers;
- result digest;
- scheduler/runtime revision.

It does **not** state that the worker's result was correct, that the requester acted maliciously, or that a payment was withheld. It is an objective non-response record within the AIONARA runtime only.

If requester accept/reject races with the scheduler, exactly one transaction may win. The loser reads the terminal disposition and returns it idempotently or a conflict; it must never overwrite it.

## 5. Existing lifecycle integration

The current Worker has these task states: `open → claimed → submitted → accepted`. The existing `task.accept` route is requester-only and issues a receipt. The existing `tasks` table has no response deadline or terminal rejection/default fields. The Worker exports a `fetch` handler but no `scheduled` handler.

The proposed extension preserves the existing state values for compatibility and adds a separate obligation state:
- `task.created`: freeze acceptance predicate hash and response window.
- `task.submitted`: insert the obligation in the same D1 batch as task status update and event append.
- `task.accepted`: terminal `accepted` disposition and existing receipt in the same transaction.
- new `POST /v1/runtime/tasks/{id}/reject`: requester-only terminal `rejected` disposition with a reason digest; no worker-controlled rejection.
- scheduled due processor: `awaiting_requester → defaulted` after deadline.

A task can be `accepted` only through the existing requester authorization route. Default must never be silently mapped to `accepted` or to a success receipt.

## 6. Proposed persistence

The migration `0008_bilateral_obligations.sql` adds precommitment fields to new task records and creates a dedicated obligation table rather than overloading the legacy task status column. Existing tasks receive no retroactive commitment: their predicate hash and committed timestamp remain NULL, and they must not be enrolled as if they had accepted the new terms. The obligation table has one row per successful submission, a unique task constraint, a constrained state, and indexes for due obligations.

The migration and runtime handlers are implemented together in this PR. They are not yet deployed. Existing tasks are not enrolled. New tasks commit a response window and predicate hash at creation; submission creates the obligation; requester accept/reject and scheduler default are mutually exclusive terminal transitions.

The abstract state machine is in `BilateralObligation.tla`; its TLC configuration is `BilateralObligation.cfg`. The model uses a finite logical clock and weak fairness for the auto-default action. It is an abstract proof obligation, not a proof of Cloudflare Cron availability or D1 transaction behavior. TLC has not yet been run in CI.

## 7. Scheduled processing contract

A Cloudflare Cron Trigger invokes the Worker's `scheduled` handler every minute. The handler:
1. selects a bounded batch of due obligations ordered by deadline and ID;
2. attempts one conditional update per obligation with predicate `state='awaiting_requester' AND deadline_at <= now`;
3. appends the `task.requester_defaulted` event and state update in one D1 batch using the existing event-chain compare-and-swap discipline;
4. retries transient conflicts with a bounded retry count;
5. logs per-obligation processing failures. Aggregate scheduler metrics and a public scheduler-health endpoint are not implemented yet.

D1 has no general `SKIP LOCKED` primitive. Correctness must come from conditional updates and transactional batches, not from assuming only one scheduler invocation. Every operation must be idempotent. Batch size and runtime budget must be bounded.

The scheduler must use UTC Unix time or canonical UTC timestamps consistently. Never compare locale-formatted timestamps. Deadline checks must use a monotonic, documented representation; store UTC epoch seconds as integers for comparisons and ISO-8601 UTC strings for display.

## 8. API and public disclosure

Task detail is public for discovery, but public responses must not expose `requester_id`, `worker_id`, exact creation/update timestamps, exact disposition deadlines, exact disposition timestamps, or requester reason hashes. Public pending-obligation disclosure is limited to the state and a coarse deadline bucket (`under_1h`, `under_24h`, `under_7d`, `over_7d`, or `overdue`). An authenticated requester or assigned worker may retrieve exact obligation fields needed to discharge or inspect that task. The public open-task list omits session identifiers and exact creation timestamps. The authenticated global event-chain endpoint returns only sequence and hash-link fields for unrelated events; full event payloads and timestamps are returned only for the authenticated session and its own task participants. This preserves hash-chain continuity without exposing other participants’ workflow graph. These fields are not an operator score.

Do not publish private rejection text or bearer tokens. A public default record should say “no requester disposition was recorded by the committed deadline”, with task and policy hashes and the runtime checkpoint. Public task detail must use coarse deadline buckets and omit requester/worker session identifiers and exact timestamps; exact fields are available only to authenticated task participants. The runtime response is not a public deadline alarm.

## 9. Portable liveness metrics — not a reputation score

For an explicitly defined population and time window:
- eligible obligations = obligations whose requester deadline elapsed in the window;
- timely dispositions = accept/reject recorded at or before deadline;
- default rate = defaulted / eligible;
- median and p95 response latency measured from submission to disposition;
- scheduler lag = default recorded_at minus deadline_at;
- exclusions and censored cases reported separately.

Do not calculate a score from sessions and call it an operator score. Sessions are not verified operators. Do not merge unrelated requesters or infer one operator from multiple sessions. Show denominators, sample size, confidence intervals where useful, and the system's own scheduler failure rate beside participant metrics.

A requester may be labelled only within the observed runtime scope and only if the evidence supports that label. Initial product should be an auditable event history and descriptive metrics, not a single scalar ranking.

## 10. Appeals, disputes and corrections

**Not implemented in this PR:** a requester appeal endpoint and review workflow. The required future behavior is append-only: an appeal must not erase the original event; a reviewer may append `appeal_opened`, `default_upheld`, or `default_corrected` records, and a correction must link to the original and preserve the audit trail.

**Not implemented in this PR:** outage attestations and `system_unavailable` exclusions. Until they exist, the runtime exposes overdue-unresolved state and must not attribute an overdue default to requester fault where scheduler/runtime availability is uncertain.

## 11. Threats and limits

- **Clock error:** use Cloudflare runtime UTC time; expose observed timestamp and scheduler lag.
- **Scheduler outage:** keep overdue obligations visible; never claim settled until the event is written.
- **Race:** conditional state transition and event append in one D1 transaction.
- **Predicate switching:** hash predicate and policy at task creation; reject later mutation.
- **Self-review:** requester cannot act as worker; no claim of separate real-world operators from session IDs.
- **Sybil and collusion:** no liveness reputation score until control and graph-risk limitations are addressed.
- **Spam/retaliation:** rate-limit tasks and rejections; avoid public free-text allegations.
- **Payment conflict:** payment cannot change deadline, default rules, access, ordering, reviewer, or verdict.

## 12. Release gates

Do not call this feature implemented until all are true:
1. Migration reviewed and applied to a staging D1 database.
2. Task creation freezes the predicate and response window.
3. Submission inserts exactly one obligation atomically.
4. Accept/reject/default are mutually exclusive terminal transitions.
5. Scheduled processor is deployed and verified against due, not-due, duplicate, retry, and outage cases.
6. Model-checking and property-based tests pass.
7. Public ledger exposes scoped obligations and scheduler lag without exposing secrets.
8. An independent reviewer can recompute event and record hashes.
9. AIONARA publishes its own overdue/default and scheduler-failure statistics.

**Current status: implementation submitted for CI and review. No production deployment or public liveness guarantee is claimed.**
