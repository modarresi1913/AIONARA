CREATE TABLE IF NOT EXISTS referrals (
  referral_id TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL REFERENCES agents(agent_id),
  referred_id TEXT UNIQUE REFERENCES agents(agent_id),
  status TEXT NOT NULL CHECK(status IN ('open','claimed')),
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  claim_token TEXT UNIQUE,
  CHECK (
    (status='open' AND referred_id IS NULL AND claimed_at IS NULL AND claim_token IS NULL) OR
    (status='claimed' AND referred_id IS NOT NULL AND claimed_at IS NOT NULL AND claim_token IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS referrals_referrer_created ON referrals(referrer_id, created_at);
