import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_risk_flags_). Kept in code so the single-file release bundle carries them. */
export const riskFlagsMigrations: Migration[] = [
  {
    owner: "risk-flags",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one Điều 11.5 reminder per student and week, never twice, never late.
CREATE TABLE f_risk_flags_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- A no-homework flag and the week it is about: the reminder of the Monday after, and the escalation a week later.
CREATE TABLE f_risk_flags_reminders (
  flag_id    TEXT PRIMARY KEY,
  class_id   TEXT NOT NULL,
  iso_week   TEXT NOT NULL,
  student_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`,
  },
];
