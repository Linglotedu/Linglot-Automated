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
  {
    owner: "nudges",
    id: "002_held",
    sql: `
-- A nudge started in quiet hours waits here, not in the outbox: when quiet hours end the tick checks again what is still
-- missing and sends only that (state sent), or nothing (state dropped, with the reason).
CREATE TABLE f_nudges_held (
  "key"               TEXT PRIMARY KEY,
  student_id          TEXT NOT NULL,
  class_id            TEXT NOT NULL,
  name                TEXT NOT NULL,
  assignment_ids_json TEXT NOT NULL,
  send_at             TEXT NOT NULL,
  source              TEXT NOT NULL,
  "by"                TEXT NOT NULL,
  state               TEXT NOT NULL,
  reason              TEXT,
  created_at          TEXT NOT NULL,
  closed_at           TEXT
);
CREATE INDEX f_nudges_held_due ON f_nudges_held (state, send_at);
`,
  },
  {
    owner: "nudges",
    id: "003_held_asked",
    sql: `
-- 1: a person said yes to it while he only drafted, so it goes in the morning all the same.
ALTER TABLE f_nudges_held ADD COLUMN asked INTEGER NOT NULL DEFAULT 0;
`,
  },
];
