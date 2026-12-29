import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_submissions_). Kept in code so the single-file release bundle carries them. */
export const submissionsMigrations: Migration[] = [
  {
    owner: "submissions",
    id: "001_init",
    sql: `
-- One row per burst of photos or files from a student (one submission). The rules' reading is kept here until the burst
-- has been quiet for burstMinutes; then the tick finishes it (vision tier when unsure, the hand-off of a score screenshot)
-- and marks it done. A restart in the middle of a burst finds the row and adds the next photos to the same submission.
CREATE TABLE f_submissions_bursts (
  submission_id TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  thread_id     TEXT NOT NULL,
  first_msg_id  TEXT NOT NULL,
  -- The assignment kind the rules read from the caption or the assignment chosen (k12, shadowing, workbook...); null when unknown.
  kind          TEXT,
  -- 1 when the caption named the kind: a later photo whose caption names another kind starts a new submission.
  kind_named    INTEGER NOT NULL DEFAULT 0,
  needs_vision  INTEGER NOT NULL DEFAULT 0,
  -- 1 in a family group a person confirmed: the bot may write one line there (an unreadable page).
  may_write     INTEGER NOT NULL DEFAULT 0,
  last_at       TEXT NOT NULL,
  state         TEXT NOT NULL,
  outcome       TEXT
);
CREATE INDEX f_submissions_bursts_student ON f_submissions_bursts (student_id, thread_id, last_at);
CREATE INDEX f_submissions_bursts_state ON f_submissions_bursts (state, last_at);
-- Every message that carried a photo or file of a submission, with its attachments (to download them later).
CREATE TABLE f_submissions_media (
  msg_id           TEXT PRIMARY KEY,
  submission_id    TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  at               TEXT NOT NULL
);
CREATE INDEX f_submissions_media_submission ON f_submissions_media (submission_id, at);
`,
  },
  {
    owner: "submissions",
    id: "002_book_questions",
    sql: `
-- "Which book is it?", asked in the child's private group about one submission: open until the family names one book.
CREATE TABLE f_submissions_book_questions (
  submission_id TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL,
  asked_at      TEXT NOT NULL,
  state         TEXT NOT NULL,
  answer        TEXT
);
CREATE INDEX f_submissions_book_questions_thread ON f_submissions_book_questions (thread_id, state, asked_at);
`,
  },
  {
    owner: "submissions",
    id: "003_read_back",
    sql: `
-- A child's group whose messages of this week are read again from Zalo, in the week he took the class on or joined the group: once, at most three tries.
CREATE TABLE f_submissions_read_back (
  thread_id TEXT NOT NULL,
  iso_week  TEXT NOT NULL,
  tries     INTEGER NOT NULL,
  at        TEXT NOT NULL,
  done      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (thread_id, iso_week)
);
`,
  },
  {
    owner: "submissions",
    id: "004_looked_at",
    sql: `
-- When the photos were last sorted. Work without a place is sorted once more when the homework of its week has changed since.
ALTER TABLE f_submissions_bursts ADD COLUMN looked_at TEXT;
UPDATE f_submissions_bursts SET looked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE state = 'done';
`,
  },
  {
    owner: "submissions",
    id: "005_read_from",
    sql: `
-- How far back a group was read: the week's homework may be handed in from the lesson before that Monday on. NULL: only from Monday on, so it is read once more.
ALTER TABLE f_submissions_read_back ADD COLUMN from_at TEXT;
`,
  },
  {
    owner: "submissions",
    id: "006_whose_lesson",
    sql: `
-- Nothing told him what day it was, nor what each lesson had taught, so notes of this week's lesson were filed as last week's. Those are sorted once more.
UPDATE f_submissions_bursts SET looked_at = '2026-12-01T00:00:00.000Z'
WHERE state = 'done' AND outcome = 'ai' AND kind = 'notebook' AND last_at >= '2026-12-27T17:00:00.000Z'
  AND submission_id IN (SELECT id FROM p_linglot_submissions WHERE classified_by = 'ai' AND late = 1);
`,
  },
];
