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
  {
    owner: "grading",
    id: "002_review",
    sql: `
-- The step ledger (StepLedger): the Sunday batch, the Sunday reminder, the Monday report to BQL and each day's late batch,
-- once each.
CREATE TABLE f_grading_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);

-- Each time a batch went to the GV (round 1 on Sunday, one more for each late send): the gradings it showed, the
-- approval it opened (NULL in trial mode: the batch was a draft) and how many notes of that approval (the GV's words
-- written with its code or as a reply to it) were read.
CREATE TABLE f_grading_rounds (
  batch_id         TEXT NOT NULL,
  round            INTEGER NOT NULL,
  class_id         TEXT NOT NULL,
  iso_week         TEXT NOT NULL,
  kind             TEXT NOT NULL,
  gv_id            TEXT,
  grading_ids_json TEXT NOT NULL,
  ask_id           TEXT,
  ask_code         TEXT,
  notes_read       INTEGER NOT NULL DEFAULT 0,
  sent_at          TEXT NOT NULL,
  PRIMARY KEY (batch_id, round)
);
CREATE INDEX f_grading_rounds_class ON f_grading_rounds (class_id, iso_week);

-- The messages of page images sent to staff (by their send key), so a reply to one binds its student's grading.
CREATE TABLE f_grading_page_msgs (
  send_key   TEXT PRIMARY KEY,
  grading_id TEXT NOT NULL,
  at         TEXT NOT NULL
);

-- A staff member's direct message that replied to a page image: the grading it binds, for the command in that message.
CREATE TABLE f_grading_quotes (
  msg_id     TEXT PRIMARY KEY,
  sender_id  TEXT NOT NULL,
  thread_id  TEXT NOT NULL,
  grading_id TEXT NOT NULL,
  at         TEXT NOT NULL
);
CREATE INDEX f_grading_quotes_sender ON f_grading_quotes (sender_id, at);
`,
  },
  {
    owner: "grading",
    id: "003_returns",
    sql: `
-- Each approved grading's return to the student's family: sent (thread_id, the score sent), no-family (no confirmed family
-- group: the score is recorded, nothing is sent) or failed (the pages could not be drawn after several tries; BQL told).
-- attempts: tries so far while pages could not be drawn. One row per grading, so a return goes once.
CREATE TABLE f_grading_returns (
  grading_id TEXT PRIMARY KEY,
  class_id   TEXT NOT NULL,
  student_id TEXT NOT NULL,
  state      TEXT NOT NULL,
  thread_id  TEXT,
  score      REAL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  at         TEXT NOT NULL
);

-- A family's dispute of returned work (a family.notice of kind dispute): the grading it is about and the item it names,
-- when the text names one. The GV was sent that page.
CREATE TABLE f_grading_disputes (
  notice_id  TEXT PRIMARY KEY,
  grading_id TEXT NOT NULL,
  exercise   TEXT,
  item       TEXT,
  at         TEXT NOT NULL
);
CREATE INDEX f_grading_disputes_grading ON f_grading_disputes (grading_id);
`,
  },
  {
    owner: "grading",
    id: "004_level_gate",
    sql: `
-- A batch made while its class's level was drafting (its eval set not passed): graded silently, never sent to the GV or
-- returned, even after the level passes (Phase 3, Task 9).
CREATE TABLE f_grading_silent (
  batch_id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  level    TEXT,
  at       TEXT NOT NULL
);

-- The §5.1 gate (items and scores over four weeks) told to BQL once per level when first reached.
CREATE TABLE f_grading_gate_told (
  level TEXT PRIMARY KEY,
  at    TEXT NOT NULL
);
`,
  },
  {
    owner: "grading",
    id: "005_flow",
    sql: `
-- When the 30 minutes of a piece of work were started again by something other than a photo: a key came, the student answered.
ALTER TABLE f_grading_queue ADD COLUMN clock_at TEXT;

-- The one question a student was asked about a piece of work: the answers read unclearly (items_json, what they said in
-- answers_json) or a photo that could not be read (photo 1). closed_at: every answer came, the time for it ran out, or the page
-- went to the teachers; what the student says after that is only passed on to them, once (told_at).
CREATE TABLE f_grading_questions (
  submission_id TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL,
  photo         INTEGER NOT NULL DEFAULT 0,
  items_json    TEXT NOT NULL DEFAULT '[]',
  answers_json  TEXT NOT NULL DEFAULT '[]',
  send_key      TEXT NOT NULL,
  asked_at      TEXT NOT NULL,
  closed_at     TEXT,
  told_at       TEXT
);
CREATE INDEX f_grading_questions_thread ON f_grading_questions (thread_id, closed_at);

-- What the model said about an answer to an open question, kept so it is asked once per answer and set of samples.
CREATE TABLE f_grading_judged (
  samples TEXT NOT NULL,
  answer  TEXT NOT NULL,
  verdict TEXT NOT NULL,
  at      TEXT NOT NULL,
  PRIMARY KEY (samples, answer)
);

-- Marked work that stays a draft for good: made while its level had not passed the eval set, or while the feature was in
-- trial mode (reason 'level' or 'shadow').
CREATE TABLE f_grading_kept (
  grading_id TEXT PRIMARY KEY,
  reason     TEXT NOT NULL,
  at         TEXT NOT NULL
);

-- The Workbook pages (and exercises) teachers set in a class's main group: numbers only, the latest words about each page.
CREATE TABLE f_grading_set (
  class_id       TEXT NOT NULL,
  page           INTEGER NOT NULL,
  exercises_json TEXT,
  at             TEXT NOT NULL,
  PRIMARY KEY (class_id, page)
);

-- Marked work the teachers were reminded to pass on, and the teacher task opened for it.
CREATE TABLE f_grading_reminded (
  grading_id TEXT PRIMARY KEY,
  task_key   TEXT NOT NULL,
  at         TEXT NOT NULL
);
`,
  },
  {
    owner: "grading",
    id: "006_here",
    sql: `
-- What Vinh solved of a piece a colleague showed him in a chat, by the hashes of its pictures: the same piece is not solved twice. Kept a month.
CREATE TABLE f_grading_solved (
  piece       TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,
  at          TEXT NOT NULL
);
`,
  },
  {
    owner: "grading",
    id: "007_found",
    sql: `
-- Which page of the class's workbook the picture was found to show, before its answers are read: {"book", "page"}, page null when it is
-- none of them. NULL: not looked for (that workbook is not kept). path is then the page alone, cut out of the photo.
ALTER TABLE f_grading_pages ADD COLUMN found_json TEXT;
`,
  },
  {
    owner: "grading",
    id: "008_wanted",
    sql: `
-- When a teacher asked for this piece, or Monday's table waited for it: it is marked although it came after the week closed or was left to
-- the teacher's hand, and goes to the teachers without the 30 minutes.
ALTER TABLE f_grading_queue ADD COLUMN wanted_at TEXT;
`,
  },
  {
    owner: "grading",
    id: "009_here",
    sql: `
-- What he marked, or showed as it was marked, in a chat: the photos and files it came in (refs_json), what was said of it, and the pictures
-- with the red marks that went out (images_json). "Mark it again" goes back to the photos, "send it to the family" to the pictures.
CREATE TABLE f_grading_here (
  id          TEXT PRIMARY KEY,
  by_id       TEXT NOT NULL,
  thread_id   TEXT NOT NULL,
  at          TEXT NOT NULL,
  student     TEXT,
  class_id    TEXT,
  grading_id  TEXT,
  refs_json   TEXT NOT NULL,
  words       TEXT NOT NULL,
  images_json TEXT NOT NULL,
  family_json TEXT NOT NULL,
  given_to    TEXT,
  given_at    TEXT
);
CREATE INDEX f_grading_here_at ON f_grading_here (at);
`,
  },
  {
    owner: "grading",
    id: "010_fair",
    sql: `
-- What a workbook page asks, read once from the centre's clean copy of the book: [{"exercise", "item", "instruction", "question"}].
CREATE TABLE f_grading_printed (
  book_id    TEXT NOT NULL,
  page       INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (book_id, page)
);
-- What was said of an answer that is not, word for word, the key's: the question with its key as a hash, the answer as it is compared. fix: the
-- one word that is only misspelt, as it should be. The same answer gets the same mark in the whole class. (Before 29/12: f_grading_judged.)
CREATE TABLE f_grading_fair (
  question TEXT NOT NULL,
  answer   TEXT NOT NULL,
  verdict  TEXT NOT NULL,
  fix      TEXT,
  at       TEXT NOT NULL,
  PRIMARY KEY (question, answer)
);
`,
  },
  {
    owner: "grading",
    id: "011_two_looks",
    sql: `
-- What the second look at a page said otherwise than the first ("Looks", look-again.ts): it shows in which exercises a second look is worth its price.
ALTER TABLE f_grading_pages ADD COLUMN looks_json TEXT;
`,
  },
];
