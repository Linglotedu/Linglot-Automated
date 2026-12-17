-- Shadow drafts are outbox rows in state 'draft'; this index serves the draft listings and the daily summary.
CREATE INDEX idx_outbox_drafts ON outbox (created_at) WHERE state = 'draft';

-- A broadcast sends one message to many threads, one at a time. state: pending_confirmation, running, done, cancelled.
CREATE TABLE broadcasts (
  id               TEXT PRIMARY KEY,
  feature          TEXT NOT NULL,
  requested_by     TEXT NOT NULL,
  message_json     TEXT NOT NULL,
  state            TEXT NOT NULL,
  retry_scheduled  INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  confirmed_by     TEXT,
  confirmed_at     TEXT,
  cancelled_by     TEXT,
  cancelled_at     TEXT
);

-- One row per planned send. A retry of a failed thread is a second row (attempt 2) at the end of the chain.
-- outbox_id is NULL until the item is released; dropped_at is set when the outbox stored nothing (feature off).
CREATE TABLE broadcast_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  broadcast_id  TEXT NOT NULL,
  position      INTEGER NOT NULL,
  thread_id     TEXT NOT NULL,
  attempt       INTEGER NOT NULL DEFAULT 1,
  outbox_id     TEXT,
  dropped_at    TEXT
);
CREATE INDEX idx_broadcast_items ON broadcast_items (broadcast_id, id);
