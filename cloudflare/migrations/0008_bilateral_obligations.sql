-- Bilateral requester disposition for tasks created after this migration.
-- Existing tasks are intentionally not retroactively enrolled: their committed_at_epoch
-- and disposition_predicate_hash remain NULL.
ALTER TABLE tasks
  ADD COLUMN requester_response_window_seconds INTEGER
    NOT NULL DEFAULT 86400
    CHECK(requester_response_window_seconds BETWEEN 60 AND 2592000);
ALTER TABLE tasks
  ADD COLUMN disposition_predicate_hash TEXT;
ALTER TABLE tasks
  ADD COLUMN committed_at_epoch INTEGER;

CREATE TABLE bilateral_obligations (
  obligation_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(task_id),
  spec_hash TEXT NOT NULL CHECK(length(spec_hash) = 64),
  requester_id TEXT NOT NULL REFERENCES agents(agent_id),
  worker_id TEXT NOT NULL REFERENCES agents(agent_id),
  committed_at_epoch INTEGER NOT NULL,
  submitted_at_epoch INTEGER NOT NULL,
  response_window_seconds INTEGER NOT NULL CHECK(response_window_seconds BETWEEN 60 AND 2592000),
  disposition_deadline_epoch INTEGER NOT NULL,
  disposition_predicate_hash TEXT NOT NULL CHECK(length(disposition_predicate_hash) = 64),
  worker_result_hash TEXT NOT NULL CHECK(length(worker_result_hash) = 64),
  requester_disposition TEXT CHECK(requester_disposition IN ('accept','reject','default_no_response')),
  requester_disposition_at_epoch INTEGER,
  requester_reason_hash TEXT CHECK(requester_reason_hash IS NULL OR length(requester_reason_hash) = 64),
  state TEXT NOT NULL CHECK(state IN ('awaiting_requester','accepted','rejected','defaulted')),
  scheduler_revision TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(disposition_deadline_epoch = submitted_at_epoch + response_window_seconds),
  CHECK(
    (state = 'awaiting_requester' AND requester_disposition IS NULL AND requester_disposition_at_epoch IS NULL)
    OR
    (state = 'accepted' AND requester_disposition = 'accept' AND requester_disposition_at_epoch IS NOT NULL)
    OR
    (state = 'rejected' AND requester_disposition = 'reject' AND requester_disposition_at_epoch IS NOT NULL)
    OR
    (state = 'defaulted' AND requester_disposition = 'default_no_response' AND requester_disposition_at_epoch IS NOT NULL)
  )
);
CREATE INDEX bilateral_obligations_due
  ON bilateral_obligations(state, disposition_deadline_epoch, obligation_id);
CREATE INDEX bilateral_obligations_requester_history
  ON bilateral_obligations(requester_id, submitted_at_epoch);

-- Prevent post-creation mutation of the committed requester policy.
CREATE TRIGGER bilateral_obligation_commitment_immutable
BEFORE UPDATE OF requester_response_window_seconds, disposition_predicate_hash, committed_at_epoch ON tasks
WHEN OLD.committed_at_epoch IS NOT NULL AND (
  NEW.requester_response_window_seconds IS NOT OLD.requester_response_window_seconds
  OR NEW.disposition_predicate_hash IS NOT OLD.disposition_predicate_hash
  OR NEW.committed_at_epoch IS NOT OLD.committed_at_epoch
)
BEGIN
  SELECT RAISE(ABORT, 'requester commitment is immutable');
END;
