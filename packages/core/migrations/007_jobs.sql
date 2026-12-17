-- One row per (feature, job) or, for per-class jobs, per (feature, job, class). key = feature:job[:class].
-- last_status: running | done | error | skipped. running_for is the due time of a run that has started and not finished.
CREATE TABLE jobs (
  key                  TEXT PRIMARY KEY,
  feature              TEXT NOT NULL,
  job_id               TEXT NOT NULL,
  class_id             TEXT,
  next_run_at          TEXT,
  last_run_at          TEXT,
  last_scheduled_for   TEXT,
  last_status          TEXT,
  last_error           TEXT,
  running_for          TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  paused_reason        TEXT,
  active               INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_jobs_feature ON jobs (feature);

-- Persisted one-off timers (SchedulePort.once). A row stays until its handler has run.
CREATE TABLE timers (
  key          TEXT PRIMARY KEY,
  at           TEXT NOT NULL,
  handler_id   TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_timers_at ON timers (at);
