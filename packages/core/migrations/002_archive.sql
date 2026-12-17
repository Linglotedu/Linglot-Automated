-- Message archive. direction: 'in' (received), 'out' (sent by the outbox), 'self' (typed by a person on the bot's own account).
CREATE TABLE messages (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  msg_id           TEXT NOT NULL UNIQUE,
  thread_id        TEXT NOT NULL,
  thread_kind      TEXT NOT NULL,
  kind             TEXT NOT NULL,
  direction        TEXT NOT NULL DEFAULT 'in',
  sender_id        TEXT NOT NULL,
  sender_name      TEXT NOT NULL DEFAULT '',
  text             TEXT,
  attachment_count INTEGER NOT NULL DEFAULT 0,
  outbox_id        TEXT,
  at               TEXT NOT NULL
);
CREATE INDEX idx_messages_thread_at ON messages (thread_id, at);
CREATE INDEX idx_messages_at ON messages (at);
