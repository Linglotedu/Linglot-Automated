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
  {
    owner: "test-cycles",
    id: "002_milestones",
    sql: `
-- What was asked of the teachers about an exam and where it stands. The date itself is in p_linglot_exams.
CREATE TABLE f_test_cycles_exams (
  class_id   TEXT NOT NULL,
  cycle      INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  -- The Monday of the last question, the date it named, and its key.
  asked_on   TEXT,
  asked_date TEXT,
  asked_key  TEXT,
  -- 1 when the question already named a date from the plan or a teacher ("giữ lịch này ạ?"), so "đúng rồi" answers it.
  asked_sure INTEGER NOT NULL DEFAULT 0,
  -- asked, fixed, moved (asked again a week before the new date), unknown (asked again next Monday).
  state      TEXT NOT NULL,
  fixed_date TEXT,
  -- When a teacher said the paper is ready.
  ready_at   TEXT,
  ready_by   TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (class_id, cycle, kind)
);
-- The reminders of the next fees, one row per class and course, until the management says they are in.
CREATE TABLE f_test_cycles_fees (
  class_id TEXT NOT NULL,
  cycle    INTEGER NOT NULL,
  first_on TEXT NOT NULL,
  last_on  TEXT NOT NULL,
  done_at  TEXT,
  done_by  TEXT,
  PRIMARY KEY (class_id, cycle)
);
`,
  },
];
