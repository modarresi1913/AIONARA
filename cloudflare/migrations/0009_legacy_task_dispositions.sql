-- Explicit, write-once requester dispositions for submitted tasks that predate
-- the bilateral-obligation migration. These records do not create deadlines,
-- scheduler defaults, or retroactive liveness commitments.
CREATE TABLE legacy_dispositions (
  task_id TEXT PRIMARY KEY REFERENCES tasks(task_id),
  requester_id TEXT NOT NULL REFERENCES agents(agent_id),
  worker_id TEXT NOT NULL REFERENCES agents(agent_id),
  result_hash TEXT NOT NULL CHECK(length(result_hash) = 64),
  disposition TEXT NOT NULL CHECK(disposition IN ('accept', 'reject')),
  reason_hash TEXT CHECK(reason_hash IS NULL OR length(reason_hash) = 64),
  recorded_at_epoch INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (
    (disposition = 'accept' AND reason_hash IS NULL)
    OR
    (disposition = 'reject' AND reason_hash IS NOT NULL)
  )
);

CREATE INDEX legacy_dispositions_requester_history
  ON legacy_dispositions(requester_id, recorded_at_epoch);

-- A legacy disposition is valid only for a submitted/accepted task with no
-- committed bilateral policy, and must bind to the stored requester, worker,
-- and result digest.
CREATE TRIGGER legacy_disposition_matches_untracked_task
BEFORE INSERT ON legacy_dispositions
WHEN NOT EXISTS (
  SELECT 1 FROM tasks t
  WHERE t.task_id = NEW.task_id
    AND t.requester_id = NEW.requester_id
    AND t.worker_id = NEW.worker_id
    AND t.result_hash = NEW.result_hash
    AND t.status IN ('submitted', 'accepted')
    AND t.committed_at_epoch IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'legacy disposition requires matching untracked task');
END;

CREATE TRIGGER legacy_disposition_immutable
BEFORE UPDATE ON legacy_dispositions
BEGIN
  SELECT RAISE(ABORT, 'legacy disposition is immutable');
END;
