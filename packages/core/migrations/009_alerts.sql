-- Every alert the platform raised, so digests survive a restart. A repeat of the same key within an hour is not a new
-- row: repeat_count goes up. sent_to lists the sinks that took the alert, comma-separated. digested_at is set once a
-- digest has reported the row.
CREATE TABLE alerts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  at           TEXT NOT NULL,
  level        TEXT NOT NULL,
  key          TEXT NOT NULL,
  title_vi     TEXT NOT NULL,
  detail_vi    TEXT NOT NULL,
  sent_to      TEXT NOT NULL DEFAULT '',
  digested_at  TEXT,
  repeat_count INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_alerts_key_at ON alerts (key, at);
CREATE INDEX idx_alerts_at ON alerts (at);
