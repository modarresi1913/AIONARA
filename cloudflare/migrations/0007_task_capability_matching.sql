ALTER TABLE tasks
  ADD COLUMN required_capabilities_json TEXT NOT NULL DEFAULT '[]';
