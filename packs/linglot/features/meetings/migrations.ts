import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_meetings_). Kept in code so the single-file release bundle carries them. */
export const meetingsMigrations: Migration[] = [
  {
    owner: "meetings",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one row per time-relative step, so a restart never runs a step twice.
CREATE TABLE f_meetings_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- One row per meeting: id is its date (yyyy-mm-dd). state: draft (called while the feature was in shadow, never real),
-- called, cancelled, held (the attendance was entered, even when everyone came).
CREATE TABLE f_meetings_meetings (
  id        TEXT PRIMARY KEY,
  called_by TEXT NOT NULL,
  notice_at TEXT NOT NULL,
  state     TEXT NOT NULL
);
-- A staff member asked for permission by direct message on the meeting day before it started; the first one stands.
CREATE TABLE f_meetings_excuses (
  meeting_id TEXT NOT NULL,
  person_id  TEXT NOT NULL,
  kind       TEXT NOT NULL,
  text       TEXT NOT NULL,
  at         TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (meeting_id, person_id)
);
-- Who was absent or late, as BQL entered it. Everyone not listed came on time.
CREATE TABLE f_meetings_attendance (
  meeting_id TEXT NOT NULL,
  person_id  TEXT NOT NULL,
  status     TEXT NOT NULL,
  PRIMARY KEY (meeting_id, person_id)
);
`,
  },
];
