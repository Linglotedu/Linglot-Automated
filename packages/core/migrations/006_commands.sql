-- Every command that reaches the bus leaves one audit row, whatever its outcome.
CREATE TABLE audit (
  id              TEXT PRIMARY KEY,
  at              TEXT NOT NULL,
  correlation_id  TEXT NOT NULL,
  actor           TEXT NOT NULL,
  action          TEXT NOT NULL,
  args_json       TEXT NOT NULL,
  status          TEXT NOT NULL,
  result_json     TEXT,
  reason          TEXT NOT NULL,
  confirmed_by    TEXT
);
CREATE INDEX idx_audit_at ON audit (at);
CREATE INDEX idx_audit_action ON audit (action, at);

-- kind: real (an executed action), shadow (a shadow run; never blocks a real run), pending (an open approval).
CREATE TABLE idempotency (
  key          TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('real', 'shadow', 'pending')),
  outcome_json TEXT,
  ask_id       TEXT,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (key, kind)
);
CREATE INDEX idx_idempotency_ask ON idempotency (ask_id) WHERE ask_id IS NOT NULL;

-- Runtime-only feature modes: the declared defaults live in code, a row exists only after someone set a mode.
CREATE TABLE feature_modes (
  feature  TEXT PRIMARY KEY,
  mode     TEXT NOT NULL CHECK (mode IN ('off', 'shadow', 'confirm', 'auto')),
  set_by   TEXT NOT NULL,
  reason   TEXT NOT NULL,
  set_at   TEXT NOT NULL
);
