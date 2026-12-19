import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_nudges_). Kept in code so the single-file release bundle carries them. */
export const nudgesMigrations: Migration[] = [
  {
    owner: "nudges",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one row per round of a class, so a restart never runs a round twice.
CREATE TABLE f_nudges_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- Each assignment named to a student in a nudge (a round, a class reminder or a teacher's request in the family's group),
-- so the same assignment is never nudged twice within repeatHours. shadow = 1: a draft, counted only while in shadow.
CREATE TABLE f_nudges_sent (
  student_id    TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  -- When the nudge goes (the end of quiet hours when it was held).
  at            TEXT NOT NULL,
  shadow        INTEGER NOT NULL,
  -- round, class or student: what sent it.
  source        TEXT NOT NULL,
  "by"          TEXT NOT NULL
);
CREATE INDEX f_nudges_sent_student ON f_nudges_sent (student_id, assignment_id, at);
-- A class reminder asked by a person: one per class per day (the day it goes).
CREATE TABLE f_nudges_class_days (
  class_id TEXT NOT NULL,
  day      TEXT NOT NULL,
  shadow   INTEGER NOT NULL,
  "by"     TEXT NOT NULL,
  at       TEXT NOT NULL,
  PRIMARY KEY (class_id, day, shadow)
);
`,
  },
];
