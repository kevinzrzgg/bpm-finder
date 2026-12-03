-- BPM Finder core tables. Shapes follow the backend contract
-- (.shipsite/plan/backend-contract.md data_stores) plus the platform's
-- fixed shipsite_contact_messages shape (owner-accounts.md, Contact form).
-- Apply with: npx wrangler d1 migrations apply DB --env preview --remote
-- (and --env production for the visitors' database).

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro_monthly','pro_annual','pro_lifetime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS library_tracks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  filename TEXT NOT NULL,
  bpm REAL NOT NULL,
  octave TEXT,
  "key" TEXT,
  camelot TEXT,
  confidence REAL,
  first_beat_offset REAL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_library_user ON library_tracks(user_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  processor_ref TEXT NOT NULL,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Platform contact table: the Studio inbox reads exactly this shape
-- (id "msg_" + 16 lowercase hex, path the page it was sent from, payload a
-- JSON object with name/email/message, created_at an ISO time).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT
);

-- The site's own counters (the real completed-analysis count the home page
-- shows) and an append-only log that keeps purchase/refund detail
-- (tier + amount_usd) for the owner's revenue read.
CREATE TABLE IF NOT EXISTS shipsite_events (
  metric TEXT PRIMARY KEY,
  total INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipsite_event_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL,
  props TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_event_log_metric ON shipsite_event_log(metric, created_at);
