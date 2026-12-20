import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_answer_keys_). The keys themselves are the pack's (`p_linglot_answer_keys`). */
export const answerKeysMigrations: Migration[] = [
  {
    owner: "answer-keys",
    id: "001_init",
    sql: `
-- Photos sent by people who may add keys, so "đáp án trang 24" right after a photo reads it. Kept two days; used once.
CREATE TABLE f_answer_keys_photos (
  msg_id           TEXT PRIMARY KEY,
  thread_id        TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  at               TEXT NOT NULL,
  used_at          TEXT
);
CREATE INDEX f_answer_keys_photos_sender ON f_answer_keys_photos (sender_id, thread_id, at);
-- A draft key read back to the person who sent it, with the code of the approval its "ok" answers.
CREATE TABLE f_answer_keys_drafts (
  key_id     TEXT PRIMARY KEY,
  by         TEXT NOT NULL,
  thread_id  TEXT NOT NULL,
  ask_code   TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- A book page grading met without an approved key: asked once of the GV of the first class that needed it.
CREATE TABLE f_answer_keys_missing (
  book_id  TEXT NOT NULL,
  page     INTEGER NOT NULL,
  class_id TEXT NOT NULL,
  first_at TEXT NOT NULL,
  asked_at TEXT,
  asked_to TEXT,
  PRIMARY KEY (book_id, page)
);
-- A class whose book nobody named: its GV is asked once.
CREATE TABLE f_answer_keys_book_asks (
  class_id TEXT PRIMARY KEY,
  first_at TEXT NOT NULL,
  asked_at TEXT,
  asked_to TEXT
);
`,
  },
];
