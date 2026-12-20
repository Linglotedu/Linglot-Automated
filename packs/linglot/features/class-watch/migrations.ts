import type { Migration } from "@linglot/core";

/**
 * The feature's tables (prefix f_class_watch_). The rotation turns themselves live in the pack's `p_linglot_rotation`, which
 * Phase 3's grading reads. Kept in code so the single-file release bundle carries them.
 */
export const classWatchMigrations: Migration[] = [
  {
    owner: "class-watch",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one rotation message per class and week, one new-student line per GV and day.
CREATE TABLE f_class_watch_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
`,
  },
];
