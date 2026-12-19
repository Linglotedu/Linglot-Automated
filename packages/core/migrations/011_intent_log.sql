-- Natural-language commands: one row per AI resolution (what the model chose, how sure, what the bot did). Never the
-- message text. `correlation_id` joins the AI ledger row (`ai_calls`) of the same message.
CREATE TABLE intent_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  at             TEXT NOT NULL,
  correlation_id TEXT,
  kind           TEXT NOT NULL,
  action         TEXT,
  confidence     REAL,
  outcome        TEXT NOT NULL
);
CREATE INDEX idx_intent_log_at ON intent_log (at);
