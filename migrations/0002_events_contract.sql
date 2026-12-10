-- shipsite_events becomes the event record's contract shape: one row per
-- event (id TEXT, name, path, props JSON text, occurred_at ISO, sid).
-- The old per-metric counter table is kept as shipsite_events_counters and
-- every row already there is carried over as one legacy event row, so no
-- stored count is lost.
ALTER TABLE shipsite_events RENAME TO shipsite_events_counters;

CREATE TABLE shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT
);

CREATE INDEX shipsite_events_name_idx ON shipsite_events (name);

INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid)
  SELECT 'evt_legacy_' || metric, metric, NULL, NULL, updated_at, NULL
  FROM shipsite_events_counters;
