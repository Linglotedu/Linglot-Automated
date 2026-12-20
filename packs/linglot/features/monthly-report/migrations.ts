import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_monthly_report_). Kept in code so the single-file release bundle carries them. */
export const monthlyReportMigrations: Migration[] = [
  {
    owner: "monthly-report",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one report per month.
CREATE TABLE f_monthly_report_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);

-- How much of the month's AI limit was used, as a percentage, last seen in that month (the gateway only knows the current
-- month, and the report of a month is written on the first day of the next). A percentage only: never an amount.
CREATE TABLE f_monthly_report_ai (
  month   TEXT PRIMARY KEY,
  percent REAL NOT NULL,
  at      TEXT NOT NULL
);
`,
  },
];
