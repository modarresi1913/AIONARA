-- Public, bounded accessibility-problem oracle receipts and privacy-minimizing traffic counters.
CREATE TABLE accessibility_problem_receipts (
  receipt_id TEXT PRIMARY KEY,
  receipt_json TEXT NOT NULL,
  receipt_sha256 TEXT NOT NULL CHECK(length(receipt_sha256) = 64),
  verdict TEXT NOT NULL CHECK(verdict IN ('verified', 'disputed')),
  created_at TEXT NOT NULL
);
CREATE INDEX accessibility_problem_receipts_created_at
  ON accessibility_problem_receipts(created_at);

CREATE TABLE accessibility_problem_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL CHECK(path IN ('/problem', '/problem/solve', '/receipts')),
  ua_class TEXT NOT NULL CHECK(ua_class IN ('GPTBot', 'ClaudeBot', 'Bingbot', 'PerplexityBot', 'agent_declared', 'other_bot', 'human_or_unclassified')),
  source TEXT NOT NULL DEFAULT 'direct',
  created_at TEXT NOT NULL
);
CREATE INDEX accessibility_problem_events_created_at
  ON accessibility_problem_events(created_at);
CREATE INDEX accessibility_problem_events_dimensions
  ON accessibility_problem_events(path, ua_class, source, created_at);
