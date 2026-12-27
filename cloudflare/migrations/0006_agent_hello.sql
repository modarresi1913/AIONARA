CREATE TABLE IF NOT EXISTS agent_introductions (
  introduction_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id),
  public_json TEXT NOT NULL,
  private_json TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_introductions_active
  ON agent_introductions(revoked_at, expires_at, issued_at);
CREATE TABLE IF NOT EXISTS agent_hellos (
  hello_id TEXT PRIMARY KEY,
  sender_agent_id TEXT NOT NULL REFERENCES agents(agent_id),
  recipient_agent_id TEXT NOT NULL REFERENCES agents(agent_id),
  sender_introduction_id TEXT NOT NULL REFERENCES agent_introductions(introduction_id),
  recipient_introduction_id TEXT NOT NULL REFERENCES agent_introductions(introduction_id),
  request_json TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','revoked','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  response_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_hellos_inbox
  ON agent_hellos(recipient_agent_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_agent_hellos_outbox
  ON agent_hellos(sender_agent_id, created_at);
CREATE TABLE IF NOT EXISTS agent_hello_grants (
  hello_id TEXT NOT NULL REFERENCES agent_hellos(hello_id),
  scope TEXT NOT NULL CHECK(scope IN ('basic_profile','contact_endpoint','capability_evidence')),
  created_at INTEGER NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY(hello_id, scope)
);
