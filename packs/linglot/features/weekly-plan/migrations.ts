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
  {
    owner: "weekly-plan",
    id: "002_rounds",
    sql: `
-- The draft the GV is asked about, one row per class and week: the current round (1 = the first draft, then one more for
-- each correction), its approval, and the whole plan, so a correction edits it and the Sunday post renders it.
CREATE TABLE f_weekly_plan_rounds (
  class_id  TEXT NOT NULL,
  iso_week  TEXT NOT NULL,
  round     INTEGER NOT NULL,
  nonce     TEXT NOT NULL,
  ask_id    TEXT,
  args_json TEXT NOT NULL,
  at        TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
-- What the GV wrote to change the draft of a round: state new (not read yet), applied, asked (the GV was asked to send the
-- whole line) or refused (more than three corrections). "key" names where the text came from, so it is read once.
CREATE TABLE f_weekly_plan_corrections (
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  round    INTEGER NOT NULL,
  "key"    TEXT NOT NULL,
  text     TEXT NOT NULL,
  state    TEXT NOT NULL,
  at       TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week, round, "key")
);
`,
  },
  {
    owner: "weekly-plan",
    id: "003_round_approval",
    sql: `
-- A round is drafting until the GV (or BQL, without the supplementary work) approves it; then approved_json holds the
-- exact plan that was approved, and the Sunday post renders that, never a later edit. Corrections change only a drafting round.
ALTER TABLE f_weekly_plan_rounds ADD COLUMN status TEXT NOT NULL DEFAULT 'drafting';
ALTER TABLE f_weekly_plan_rounds ADD COLUMN approved_json TEXT;
-- When the GV was first really asked about the round (NULL: drafted in shadow, or the ask did not start). A GV who was never
-- asked is never reminded, never escalated to BQL and never gets a fact.
ALTER TABLE f_weekly_plan_rounds ADD COLUMN asked_at TEXT;
`,
  },
  {
    owner: "weekly-plan",
    id: "004_file",
    sql: `
-- The plan of a class's week as it was last followed: days_json is its days ([{date, text, lessons, work}]), hash their content.
-- pending: the hash of a reading with an unusual change, followed only when the next reading still shows it.
CREATE TABLE f_weekly_plan_file (
  class_id   TEXT NOT NULL,
  monday     TEXT NOT NULL,
  hash       TEXT NOT NULL,
  days_json  TEXT NOT NULL,
  pending    TEXT,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (class_id, monday)
);
-- Work the rules could not read in a cell, as the AI read it: once per wording. tries: failed attempts (it is left after three).
CREATE TABLE f_weekly_plan_cells (
  words     TEXT PRIMARY KEY,
  work_json TEXT,
  tries     INTEGER NOT NULL DEFAULT 0,
  at        TEXT NOT NULL
);
-- Pictures staff posted in the main group on the weekend, until one is the week's plan. state: new, plan, other or failed.
CREATE TABLE f_weekly_plan_pictures (
  msg_id           TEXT PRIMARY KEY,
  class_id         TEXT NOT NULL,
  monday           TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  state            TEXT NOT NULL,
  at               TEXT NOT NULL
);
CREATE INDEX f_weekly_plan_pictures_week ON f_weekly_plan_pictures (class_id, monday, state);
`,
  },
  {
    owner: "weekly-plan",
    id: "005_posted_days",
    sql: `
-- What the posted plan says, [{date, text}], until it has been compared with the file. A plan typed out is a row too, state plan with no attachment.
ALTER TABLE f_weekly_plan_pictures ADD COLUMN days_json TEXT;
`,
  },
];
