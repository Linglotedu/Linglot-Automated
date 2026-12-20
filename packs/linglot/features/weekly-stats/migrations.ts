import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_weekly_stats_). Kept in code so the single-file release bundle carries them. */
export const weeklyStatsMigrations: Migration[] = [
  {
    owner: "weekly-stats",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): the Sunday close, the Monday draft, reminder, BQL decision and 12:00 check, once each.
CREATE TABLE f_weekly_stats_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- The stats the GV is asked about, one row per class and week: the current round (1 = the first draft, one more for each
-- correction), its approval, and the whole table. status: drafting (waiting), posted, or skipped (12:00 passed).
-- notes_read: how many notes of the round's approval (the GV's words written with its code) were read as corrections.
CREATE TABLE f_weekly_stats_rounds (
  class_id    TEXT NOT NULL,
  iso_week    TEXT NOT NULL,
  round       INTEGER NOT NULL,
  nonce       TEXT NOT NULL,
  ask_id      TEXT,
  ask_code    TEXT,
  asked_at    TEXT,
  args_json   TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'drafting',
  approved_by TEXT,
  posted_at   TEXT,
  notes_read  INTEGER NOT NULL DEFAULT 0,
  at          TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
-- A staff member of the class posted the week's stats in the main group themselves on the Monday: who and when. The bot
-- then posts nothing (an approval still waiting included), reminds nobody and records no fact.
CREATE TABLE f_weekly_stats_by_person (
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  "by"     TEXT NOT NULL,
  at       TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
`,
  },
  {
    owner: "weekly-stats",
    id: "002_sent_at",
    sql: `
-- When the outbox confirmed the round's table went out to the main group: the praise and stats.posted follow it, once.
ALTER TABLE f_weekly_stats_rounds ADD COLUMN sent_at TEXT;
`,
  },
  {
    owner: "weekly-stats",
    id: "003_monday_table",
    sql: `
-- Pictures a staff member posted in the main group while the week's table is due: looked at once each, to see whether one is
-- the table. state: new, table, other, unread, left (not looked at: enough were).
CREATE TABLE f_weekly_stats_pictures (
  msg_id           TEXT PRIMARY KEY,
  class_id         TEXT NOT NULL,
  iso_week         TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  sender_name      TEXT NOT NULL DEFAULT '',
  caption          TEXT NOT NULL DEFAULT '',
  attachments_json TEXT NOT NULL,
  state            TEXT NOT NULL,
  at               TEXT NOT NULL
);
CREATE INDEX f_weekly_stats_pictures_state ON f_weekly_stats_pictures (state, at);
-- A class's week whose marks changed: the tick writes it into the class's file.
CREATE TABLE f_weekly_stats_dirty (
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  at       TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
-- The notebook chosen for a week's post, so the same child is not chosen weeks running. student_id '' when there was none.
CREATE TABLE f_weekly_stats_best (
  class_id   TEXT NOT NULL,
  iso_week   TEXT NOT NULL,
  student_id TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT '',
  path       TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (class_id, iso_week)
);
`,
  },
];
