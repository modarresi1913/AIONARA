-- Receipts for externally observable GitHub merge dispositions.
-- A receipt records only public API fields; it is not a signed GitHub attestation.
CREATE TABLE IF NOT EXISTS external_merge_receipts (
  receipt_id TEXT PRIMARY KEY,
  repo_full_name TEXT NOT NULL,
  pr_number INTEGER NOT NULL CHECK(pr_number > 0),
  merge_commit_sha TEXT NOT NULL CHECK(length(merge_commit_sha) = 40),
  receipt_json TEXT NOT NULL,
  receipt_sha256 TEXT NOT NULL CHECK(length(receipt_sha256) = 64),
  created_at TEXT NOT NULL,
  UNIQUE(repo_full_name, pr_number)
);
CREATE INDEX IF NOT EXISTS idx_external_merge_receipts_created
  ON external_merge_receipts(created_at DESC);
