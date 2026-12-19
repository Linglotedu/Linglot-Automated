import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_weekly_plan_). Kept in code so the single-file release bundle carries them. */
export const weeklyPlanMigrations: Migration[] = [
  {
    owner: "weekly-plan",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one row per time-relative step, so a restart never runs a step twice.
CREATE TABLE f_weekly_plan_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- What the GV sent as supplementary work for a class's coming week, in the order it arrived (kind: text, photo or file).
CREATE TABLE f_weekly_plan_material (
  class_id  TEXT NOT NULL,
  iso_week  TEXT NOT NULL,
  seq       INTEGER NOT NULL,
  kind      TEXT NOT NULL,
  text      TEXT,
  media_ref TEXT,
  msg_id    TEXT,
  at        TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week, seq)
);
-- How the GV ended the collection for a class's week: "none" (no supplementary work) or "closed" (that is all).
CREATE TABLE f_weekly_plan_collect (
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  state    TEXT NOT NULL,
  msg_id   TEXT,
  at       TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
`,
  },
];
