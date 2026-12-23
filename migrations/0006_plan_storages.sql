-- Widen users.plan for the 2026-12 pricing contract: studio_monthly,
-- studio_annual and credit_pack join free / pro_monthly / pro_annual /
-- pro_lifetime. SQLite cannot change a CHECK constraint, so users is rebuilt.
-- D1 enforces foreign keys and sessions / library_tracks / subscriptions all
-- reference users(id), and a PRAGMA set in one statement does not hold across
-- a migration, so the children are rebuilt against the new table in the same
-- pass: renaming users away rewrites their REFERENCES clauses to users_old,
-- users_new takes the users name, each child is copied into a twin that
-- references users again, and only then is users_old dropped. No row is lost
-- and no count changes; verified after apply on preview and production.
-- Apply with: npx wrangler d1 migrations apply DB --env preview --remote
-- (and again with --env production for the visitors' database).

CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro_monthly','pro_annual','pro_lifetime','studio_monthly','studio_annual','credit_pack')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT,
  picture TEXT
);
INSERT INTO users_new (id, google_sub, email, plan, created_at, name, picture)
  SELECT id, google_sub, email, plan, created_at, name, picture FROM users;

ALTER TABLE users RENAME TO users_old;
ALTER TABLE users_new RENAME TO users;

CREATE TABLE sessions_new (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO sessions_new (token, user_id, expires_at, created_at)
  SELECT token, user_id, expires_at, created_at FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;

CREATE TABLE library_tracks_new (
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
INSERT INTO library_tracks_new
  SELECT id, user_id, filename, bpm, octave, "key", camelot, confidence, first_beat_offset, updated_at FROM library_tracks;
DROP TABLE library_tracks;
ALTER TABLE library_tracks_new RENAME TO library_tracks;
CREATE INDEX IF NOT EXISTS idx_library_user ON library_tracks(user_id);

CREATE TABLE subscriptions_new (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  processor_ref TEXT NOT NULL,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO subscriptions_new (user_id, processor_ref, plan, status, updated_at)
  SELECT user_id, processor_ref, plan, status, updated_at FROM subscriptions;
DROP TABLE subscriptions;
ALTER TABLE subscriptions_new RENAME TO subscriptions;

DROP TABLE users_old;
