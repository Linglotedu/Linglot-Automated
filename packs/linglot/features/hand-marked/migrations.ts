import type { Migration } from "@linglot/core";

/**
 * The feature's tables (prefix f_hand_marked_): the step ledger, the students the teacher marks by hand each week, and the
 * messages that told the teachers. Kept in code so the single-file release bundle carries them.
 */
export const handMarkedMigrations: Migration[] = [
  {
    owner: "hand-marked",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one Monday message per class and week.
CREATE TABLE f_hand_marked_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- The students a class's teacher marks by hand in a week (one or two). announced_at: the teachers were told; done_at: the
-- teacher's marked picture or mark came.
CREATE TABLE f_hand_marked_turns (
  class_id     TEXT NOT NULL,
  iso_week     TEXT NOT NULL,
  student_id   TEXT NOT NULL,
  set_by       TEXT NOT NULL,
  set_at       TEXT NOT NULL,
  announced_at TEXT,
  done_by      TEXT,
  done_at      TEXT,
  PRIMARY KEY (class_id, iso_week, student_id)
);
-- Each message that told the teachers of a week's choice (the first, and one after every change): its key is the teacher task's.
CREATE TABLE f_hand_marked_msgs (
  "key"    TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  at       TEXT NOT NULL
);
CREATE INDEX f_hand_marked_msgs_week ON f_hand_marked_msgs (class_id, iso_week);
`,
  },
];
