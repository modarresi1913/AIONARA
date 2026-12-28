-- PROPOSAL ONLY: do not apply until Worker handlers and tests ship together.
-- Existing tasks retain NULL commitment metadata and are not retroactively enrolled.
ALTER TABLE tasks
  ADD COLUMN requester_response_window_seconds INTEGER
    NOT NULL DEFAULT 86400
    CHECK(requester_response_window_seconds BETWEEN 60 AND 2592000);
ALTER TABLE tasks
  ADD COLUMN disposition_predicate_hash TEXT;
ALTER TABLE tasks
  ADD COLUMN committed_at_epoch INTEGER;

-- One obligation is created atomically with each successful task.submitted event.
CREATE TABLE IF NOT EXISTS bilateral_obligations (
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
CREATE INDEX IF NOT EXISTS bilateral_obligations_due
  ON bilateral_obligations(state, disposition_deadline_epoch, obligation_id);
CREATE INDEX IF NOT EXISTS bilateral_obligations_requester_history
  ON bilateral_obligations(requester_id, submitted_at_epoch);
