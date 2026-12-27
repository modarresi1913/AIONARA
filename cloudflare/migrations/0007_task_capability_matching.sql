ALTER TABLE tasks
  ADD COLUMN required_capabilities_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_tasks_status_created
  ON tasks(status, created_at);
