-- Paid checkout can complete before a Google account exists. The entitlement
-- waits here, keyed by the email collected at checkout, and is applied when that
-- email later signs in (subscriptions.user_id still requires a users row).
CREATE TABLE IF NOT EXISTS pending_entitlements (
  email TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  processor_ref TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
