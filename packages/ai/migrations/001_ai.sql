-- AI gateway ledger: one row per provider attempt (failed attempts too, ok = 0), so cost and reliability are both visible.
CREATE TABLE ai_calls (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  at             TEXT NOT NULL,
  feature        TEXT NOT NULL,
  tier           TEXT NOT NULL,
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  prompt_id      TEXT NOT NULL,
  prompt_version INTEGER NOT NULL,
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  cost_usd       REAL NOT NULL DEFAULT 0,
  ok             INTEGER NOT NULL,
  error          TEXT,
  correlation_id TEXT
);
CREATE INDEX idx_ai_calls_at ON ai_calls (at);

-- One row per budget period (for example "day:2026-12-18") for which the 80 % warning was already raised.
CREATE TABLE ai_budget_alerts (
  period    TEXT PRIMARY KEY,
  raised_at TEXT NOT NULL
);
