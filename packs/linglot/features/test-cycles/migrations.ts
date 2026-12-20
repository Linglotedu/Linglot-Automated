import type { Migration } from "@linglot/core";

/**
 * The feature's tables (prefix f_test_cycles_). The finished cycles themselves live in the pack's `p_linglot_test_cycles`,
 * which the monthly report reads. Kept in code so the single-file release bundle carries them.
 */
export const testCyclesMigrations: Migration[] = [
  {
    owner: "test-cycles",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one notice per test, one scores reminder per test, one line per class and cycle.
CREATE TABLE f_test_cycles_steps (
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
