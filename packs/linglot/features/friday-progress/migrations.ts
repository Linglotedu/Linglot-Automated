import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_friday_progress_). Kept in code so the single-file release bundle carries them. */
export const fridayProgressMigrations: Migration[] = [
  {
    owner: "friday-progress",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one row per class and week, so a restart never posts a table twice.
CREATE TABLE f_friday_progress_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- A staff member posted the week's table themselves: who and when. The action reads it, so a table whose approval was still
-- waiting when the person posted is not posted a second time.
CREATE TABLE f_friday_progress_by_person (
  "key" TEXT PRIMARY KEY,
  "by"  TEXT NOT NULL,
  at    TEXT NOT NULL
);
`,
  },
];
