-- Outbox: every message the bot sends to the channel is a row here. send log feeds the rate limiter.
CREATE TABLE outbox (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT NOT NULL UNIQUE,
  thread_id       TEXT NOT NULL,
  thread_kind     TEXT NOT NULL,
  purpose         TEXT NOT NULL DEFAULT 'message',
  message_json    TEXT NOT NULL,
  reaction_json   TEXT,
  priority        INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  part_group      TEXT NOT NULL,
  part_index      INTEGER NOT NULL DEFAULT 0,
  not_before      TEXT,
  deadline        TEXT,
  feature         TEXT NOT NULL,
  correlation_id  TEXT NOT NULL,
  state           TEXT NOT NULL,
  reason          TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  late_emitted    INTEGER NOT NULL DEFAULT 0,
  sent_msg_id     TEXT,
  sent_cli_msg_id TEXT,
  sent_at         TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_outbox_idempotency ON outbox (idempotency_key) WHERE state <> 'draft';
CREATE INDEX idx_outbox_state ON outbox (state, priority, seq);
CREATE INDEX idx_outbox_part_group ON outbox (part_group, part_index);
CREATE TABLE outbox_sends (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL,
  purpose   TEXT NOT NULL,
  at        TEXT NOT NULL
);
CREATE INDEX idx_outbox_sends_at ON outbox_sends (at);
CREATE INDEX idx_outbox_sends_thread ON outbox_sends (thread_id, at);
