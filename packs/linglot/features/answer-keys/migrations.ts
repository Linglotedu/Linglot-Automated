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
  {
    owner: "answer-keys",
    id: "002_files",
    sql: `
-- Keys sent as a file (a whole key book) or as several photos: collecting (more photos may come), reading, asked (put to the
-- sender once), saved, dropped. asked 1: the sender told Vinh it is a key, so he answers even when he can read nothing.
-- pages_json: the workbook pages they named.
CREATE TABLE f_answer_keys_files (
  id               TEXT PRIMARY KEY,
  by               TEXT NOT NULL,
  thread_id        TEXT NOT NULL,
  class_id         TEXT,
  book_id          TEXT,
  asked            INTEGER NOT NULL DEFAULT 0,
  pages_json       TEXT NOT NULL DEFAULT '[]',
  msg_ids_json     TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  too_long         INTEGER NOT NULL DEFAULT 0,
  state            TEXT NOT NULL,
  last_at          TEXT NOT NULL,
  created_at       TEXT NOT NULL
);
CREATE INDEX f_answer_keys_files_state ON f_answer_keys_files (state, last_at);

-- The sheets of such a file, each read once by the vision tier (result_json); unread: it could not be.
CREATE TABLE f_answer_keys_sheets (
  file_id     TEXT NOT NULL,
  idx         INTEGER NOT NULL,
  path        TEXT,
  state       TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  result_json TEXT,
  PRIMARY KEY (file_id, idx)
);

-- The unit a book page belongs to, as a key named it.
CREATE TABLE f_answer_keys_units (
  book_id TEXT NOT NULL,
  page    INTEGER NOT NULL,
  unit    TEXT NOT NULL,
  PRIMARY KEY (book_id, page)
);
`,
  },
  {
    owner: "answer-keys",
    id: "003_no_key",
    sql: `
-- "Không có đáp án", "em tự chấm đi" written in a teacher group without calling Vinh: taken in at the next minute unless it was answered already.
CREATE TABLE f_answer_keys_no_key (
  msg_id    TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  by        TEXT NOT NULL,
  page      INTEGER,
  at        TEXT NOT NULL,
  done_at   TEXT
);
`,
  },
];
