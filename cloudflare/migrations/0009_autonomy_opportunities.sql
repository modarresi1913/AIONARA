-- Persist deterministic, evidence-backed task/agent opportunities discovered by the scheduled engine.
-- This is a recommendation index only: it never claims tasks, creates sessions, or contacts agents.
CREATE TABLE IF NOT EXISTS autonomy_opportunities (
  opportunity_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  introduction_id TEXT NOT NULL REFERENCES agent_introductions(introduction_id),
  matched_capabilities_json TEXT NOT NULL,
  coverage REAL NOT NULL CHECK(coverage > 0 AND coverage <= 1),
  evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256) = 64),
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  UNIQUE(task_id, introduction_id)
);
CREATE INDEX IF NOT EXISTS idx_autonomy_opportunities_recent
  ON autonomy_opportunities(last_seen_at DESC, coverage DESC);
