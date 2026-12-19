import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_scores_capture_). Kept in code so the single-file release bundle carries them. */
export const scoresCaptureMigrations: Migration[] = [
  {
    owner: "scores-capture",
    id: "001_init",
    sql: `
-- One row per TAK12 or shadowing result screenshot handed over by the submissions feature. state: open, reading, done.
-- The tick reads it once: the row is claimed (reading) before the vision call, so a crash never reads it twice; a read
-- cut off that way is closed later as interrupted. outcome: read, unreadable, ai-failed, download-failed, no-images,
-- interrupted, gone. Anything but read (and gone) is a line for the GV in the Monday draft, until a score for that
-- student and kind exists.
CREATE TABLE f_scores_capture_reads (
  submission_id    TEXT PRIMARY KEY,
  student_id       TEXT NOT NULL,
  class_id         TEXT NOT NULL,
  for_week         TEXT NOT NULL,
  kind             TEXT NOT NULL,
  thread_id        TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  received_at      TEXT NOT NULL,
  state            TEXT NOT NULL,
  outcome          TEXT,
  result_json      TEXT,
  read_at          TEXT
);
CREATE INDEX f_scores_capture_reads_state ON f_scores_capture_reads (state, received_at);
CREATE INDEX f_scores_capture_reads_week ON f_scores_capture_reads (class_id, for_week);
`,
  },
];
