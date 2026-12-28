import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_post_check_). Kept in code so the single-file release bundle carries them. */
export const postCheckMigrations: Migration[] = [
  {
    owner: "post-check",
    id: "001_init",
    sql: `
-- Posts of the staff still to be looked at, or looked at lately. event_json: the text and the attachments; empty while a post
-- typed on the account itself is still to be read from the group's history, and once a post nobody could read is a week old.
CREATE TABLE f_post_check_waiting (
  msg_id     TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL,
  sender_id  TEXT NOT NULL,
  at         TEXT NOT NULL,
  event_json TEXT,
  state      TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'done', 'failed')),
  tries      INTEGER NOT NULL DEFAULT 0,
  looked_at  TEXT
);
CREATE INDEX f_post_check_waiting_state ON f_post_check_waiting (state, group_id, sender_id, at);
-- What was posted where and when, never its words or pictures. days_json: the lessons and days off a plan names.
CREATE TABLE f_post_check_posts (
  msg_id    TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('plan', 'homework', 'report', 'recording', 'results', 'stranger')),
  group_id  TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  at        TEXT NOT NULL,
  date      TEXT,
  lesson    INTEGER,
  days_json TEXT,
  PRIMARY KEY (msg_id, kind)
);
CREATE INDEX f_post_check_posts_group ON f_post_check_posts (group_id, at);
-- seen_at: he watches the group since then. read_from: everything posted in it since then is known. read_at: its history was read
-- (or refused for good).
CREATE TABLE f_post_check_groups (
  group_id  TEXT PRIMARY KEY,
  seen_at   TEXT NOT NULL,
  read_from TEXT NOT NULL,
  read_at   TEXT,
  tries     INTEGER NOT NULL DEFAULT 0,
  tried_at  TEXT
);
-- The step ledger (StepLedger): one row per table and week, so a restart never sends one twice.
CREATE TABLE f_post_check_steps (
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
    owner: "post-check",
    id: "002_reading",
    sql: `
-- Which reading a post was last taken in with (READING): an older one is taken in again.
ALTER TABLE f_post_check_waiting ADD COLUMN reading INTEGER NOT NULL DEFAULT 1;
-- The post says that there is none of it that week: "tuần sau không có bài tập bổ trợ".
ALTER TABLE f_post_check_posts ADD COLUMN "none" INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    owner: "post-check",
    id: "003_unseen",
    sql: `
-- A table of his that Zalo showed to nobody (its number is 0) is in no group.
UPDATE f_post_check_posts SET group_id = '' WHERE EXISTS (SELECT 1 FROM outbox o WHERE o.sent_msg_id = '0' AND o.idempotency_key = 'weekly-stats:' || f_post_check_posts.msg_id);
`,
  },
];
