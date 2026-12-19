import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_reminders_). Kept in code so the single-file release bundle carries them. */
export const remindersMigrations: Migration[] = [
  {
    owner: "reminders",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one row per time-relative step, so a restart never runs a step twice.
CREATE TABLE f_reminders_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- A staff member posted the reminder themselves: who and when. The action reads it, so a reminder whose approval was still
-- waiting when the person posted is not posted a second time.
CREATE TABLE f_reminders_by_person (
  "key" TEXT PRIMARY KEY,
  "by"  TEXT NOT NULL,
  at    TEXT NOT NULL
);
`,
  },
];
