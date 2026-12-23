import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_class_insight_). Kept in code so the single-file release bundle carries them. */
export const classInsightMigrations: Migration[] = [
  {
    owner: "class-insight",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one brief per session, so a restart never sends it twice and a missed one is skipped.
CREATE TABLE f_class_insight_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- staff.remind: the GV of a class was reminded of the same waiting steps on a day (key: class, day and steps). Asked again
-- the same day, the management is told when, and nothing is sent twice.
CREATE TABLE f_class_insight_reminders (
  "key"    TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  gv_id    TEXT NOT NULL,
  "by"     TEXT NOT NULL,
  at       TEXT NOT NULL
);
`,
  },
  {
    owner: "class-insight",
    id: "002_taken_back",
    sql: `
-- Vinh's own messages that Zalo took back (zalo.unsend): asked again, he says so and leaves the earlier ones alone.
CREATE TABLE f_class_insight_taken_back (
  msg_id TEXT PRIMARY KEY,
  "by"   TEXT NOT NULL,
  at     TEXT NOT NULL
);
`,
  },
];
