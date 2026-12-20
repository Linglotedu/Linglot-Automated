import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_make_up_). The make-up lessons themselves are in the pack's `p_linglot_makeups`. */
export const makeUpMigrations: Migration[] = [
  {
    owner: "make-up",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): the day's look at each class, the reminders, one lesson message per absent child.
CREATE TABLE f_make_up_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- What the class file (tab GV CHÍNH) says was taught in a lesson, for lessons whose report on Zalo does not say.
CREATE TABLE f_make_up_lessons (
  session_id TEXT PRIMARY KEY,
  content    TEXT,
  homework   TEXT,
  recording  TEXT,
  read_at    TEXT NOT NULL
);
-- The last time the teachers were asked whether an ill child is back.
CREATE TABLE f_make_up_back (
  student_id TEXT PRIMARY KEY,
  class_id   TEXT NOT NULL,
  asked_key  TEXT NOT NULL,
  asked_on   TEXT NOT NULL
);
`,
  },
];
