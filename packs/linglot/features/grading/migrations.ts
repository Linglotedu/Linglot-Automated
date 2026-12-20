import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_grading_). Gradings, batches and disagreements are the pack's (`p_linglot_gradings` …). */
export const gradingMigrations: Migration[] = [
  {
    owner: "grading",
    id: "001_init",
    sql: `
-- Every recorded submission grading looked at, and where it stands: pending (its burst of photos is still open, or it
-- has not been looked at yet), waiting (reason 'key': no approved key yet; 'budget': the month's grading share is used
-- up), graded (grading_id), duplicate (every page was graded before), skipped (reason: not a workbook, a human TA, no
-- pages) or failed. detail_json: what it waits for (the pages with no key), so key.missing is emitted once per change.
CREATE TABLE f_grading_queue (
  submission_id TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  state         TEXT NOT NULL,
  reason        TEXT,
  detail_json   TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  grading_id    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX f_grading_queue_state ON f_grading_queue (state, created_at);
CREATE INDEX f_grading_queue_class ON f_grading_queue (class_id, state);

-- The pages made from a submission's photos and files (idx from 0, in order), each read once by the vision tier:
-- extraction_json is what it read and read_page the book page it matched (NULL: "trang?"). A restart, a wait for the
-- budget or a key fixed later reuses the reading and never pays for it twice. error_json: why a photo gave no page.
-- duplicate_of: the submission whose page this is again (a re-sent photo is graded once). removed_at: the page file was
-- deleted after the media retention (30 days).
CREATE TABLE f_grading_pages (
  submission_id   TEXT NOT NULL,
  idx             INTEGER NOT NULL,
  path            TEXT,
  width           INTEGER,
  height          INTEGER,
  hash            TEXT,
  error_json      TEXT,
  duplicate_of    TEXT,
  extraction_json TEXT,
  read_page       INTEGER,
  created_at      TEXT NOT NULL,
  removed_at      TEXT,
  PRIMARY KEY (submission_id, idx)
);
CREATE INDEX f_grading_pages_created ON f_grading_pages (created_at);

-- A key approved or fixed (key.approved): the tick grades again the drafts of that book page that no GV touched yet.
CREATE TABLE f_grading_key_changes (
  key_id  TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  page    INTEGER NOT NULL,
  at      TEXT NOT NULL,
  done_at TEXT
);

-- The days BQL was told grading waits for the month's budget (one alert a day).
CREATE TABLE f_grading_budget_alerts (
  day TEXT PRIMARY KEY,
  at  TEXT NOT NULL
);
`,
  },
];
