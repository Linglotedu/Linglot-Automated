-- Asking a person (approvals and questions). Codes #A<n> / #E<n> come from ask_counters and are never reused.
-- state: open | approved | answered | rejected | expired. continuation: NULL (none) | pending | done | failed. notified: 1 once listeners (workflows) were told.
CREATE TABLE asks (
  id               TEXT PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  kind             TEXT NOT NULL,
  text_vi          TEXT NOT NULL,
  to_json          TEXT NOT NULL,
  approver_json    TEXT,
  extra_json       TEXT NOT NULL DEFAULT '[]',
  remind_json      TEXT NOT NULL DEFAULT '[]',
  escalate_json    TEXT NOT NULL DEFAULT '[]',
  escalate_idx     INTEGER NOT NULL DEFAULT 0,
  context_json     TEXT NOT NULL DEFAULT '{}',
  on_resolved_json TEXT,
  deadline_at      TEXT,
  window_ms        INTEGER NOT NULL DEFAULT 0,
  state            TEXT NOT NULL DEFAULT 'open',
  answer_text      TEXT,
  resolved_by      TEXT,
  resolved_thread  TEXT,
  continuation     TEXT,
  notes_json       TEXT NOT NULL DEFAULT '[]',
  notified         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  resolved_at      TEXT
);
CREATE INDEX idx_asks_state ON asks (state);

CREATE TABLE ask_counters (
  kind TEXT PRIMARY KEY,
  n    INTEGER NOT NULL
);

-- One row per message the bot sent for an ask. msg_id is filled in from send.done and matches quote-replies.
CREATE TABLE ask_targets (
  ask_id    TEXT NOT NULL REFERENCES asks (id),
  outbox_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  round     INTEGER NOT NULL DEFAULT 0,
  msg_id    TEXT,
  PRIMARY KEY (ask_id, outbox_id)
);
CREATE INDEX idx_ask_targets_msg ON ask_targets (msg_id);
CREATE INDEX idx_ask_targets_thread ON ask_targets (thread_id);

-- Generic persisted state machines (WorkflowEngine).
CREATE TABLE workflows (
  id              TEXT PRIMARY KEY,
  def_id          TEXT NOT NULL,
  state           TEXT NOT NULL,
  data_json       TEXT NOT NULL,
  next_timeout_at TEXT,
  updated_at      TEXT NOT NULL
);
