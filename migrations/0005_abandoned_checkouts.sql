-- Abandoned-checkout recovery (conversion step 8). One row per visitor id:
-- the plan they left on the hosted checkout page, when they left it, and
-- when the offer expires. The deadline is set once on the first checkout
-- and a repeat checkout never resets it; recovered marks a completed
-- payment, dismissed records the visitor's "no thanks" for good.
CREATE TABLE IF NOT EXISTS abandoned_checkouts (
  vid TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  price_usd REAL,
  billing TEXT,
  created_at TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  recovered INTEGER NOT NULL DEFAULT 0,
  dismissed INTEGER NOT NULL DEFAULT 0
);
