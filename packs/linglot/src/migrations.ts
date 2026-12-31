import type { Migration } from "@linglot/core";

/**
 * The pack's tables. The SQL is kept in code (not a .sql file) so the single-file release bundle carries it.
 * Additive only; the plugin host lints it at load.
 */
export const packMigrations: Migration[] = [
  {
    owner: "pack:linglot",
    id: "001_init",
    sql: `
-- Students of each class, imported from the class sheet. The id stays the same when the spelling changes.
CREATE TABLE p_linglot_students (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL,
  name        TEXT NOT NULL,
  sheet_row   INTEGER,
  active      INTEGER NOT NULL DEFAULT 1,
  left_at     TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX p_linglot_students_class ON p_linglot_students (class_id, active);
`,
  },
  {
    owner: "pack:linglot",
    id: "002_role_sources",
    sql: `
-- Roles the pack granted from machine.yaml, so a person removed from the file loses only those roles
-- (never a role someone gave on the admin page).
CREATE TABLE p_linglot_role_sources (
  person_id TEXT NOT NULL,
  role      TEXT NOT NULL,
  source    TEXT NOT NULL,
  PRIMARY KEY (person_id, role, source)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "003_domain",
    sql: `
-- Classes: the GV, the TA ("bot" or a person), the class sheet, the cycle counter.
CREATE TABLE p_linglot_classes (
  id            TEXT PRIMARY KEY,
  level         TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'group',
  gv_id         TEXT,
  ta            TEXT NOT NULL DEFAULT 'bot',
  chuyen_mon_id TEXT,
  sheet_id      TEXT,
  start_date    TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  zoom_link     TEXT,
  cycle_length  INTEGER NOT NULL DEFAULT 26,
  cycle_offset  INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL
);

-- Weekly lesson times. A new timetable closes the old rows (to_date) and adds new ones; history is kept.
CREATE TABLE p_linglot_class_slots (
  class_id     TEXT NOT NULL,
  weekday      INTEGER NOT NULL,
  start        TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  from_date    TEXT NOT NULL,
  to_date      TEXT
);
CREATE INDEX p_linglot_class_slots_class ON p_linglot_class_slots (class_id, weekday);

-- Holidays and pauses of a class, both days included.
CREATE TABLE p_linglot_class_breaks (
  class_id  TEXT NOT NULL,
  from_date TEXT NOT NULL,
  to_date   TEXT NOT NULL,
  reason    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX p_linglot_class_breaks_class ON p_linglot_class_breaks (class_id);

-- Sessions, id <classId>-<yyyy-mm-dd>-<hhmm>. status: planned, held, cancelled, superseded (rows are never deleted).
CREATE TABLE p_linglot_sessions (
  id            TEXT PRIMARY KEY,
  class_id      TEXT NOT NULL,
  date          TEXT NOT NULL,
  start_at      TEXT NOT NULL,
  end_at        TEXT NOT NULL,
  n             INTEGER,
  cycle         INTEGER,
  status        TEXT NOT NULL DEFAULT 'planned',
  cancel_reason TEXT,
  zoom_link_at  TEXT,
  report_at     TEXT,
  recording_url TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX p_linglot_sessions_class ON p_linglot_sessions (class_id, start_at);
CREATE INDEX p_linglot_sessions_date ON p_linglot_sessions (date, status);

-- Lesson reports as parsed from the GV's message (JSON columns).
CREATE TABLE p_linglot_session_reports (
  session_id     TEXT PRIMARY KEY,
  msg_id         TEXT,
  received_at    TEXT NOT NULL,
  fields_json    TEXT NOT NULL DEFAULT '{}',
  ratings_json   TEXT NOT NULL DEFAULT '[]',
  absentees_json TEXT NOT NULL DEFAULT '[]',
  unparsed_json  TEXT NOT NULL DEFAULT '[]'
);

-- One row per class and ISO week: the weekly plan and how it was posted.
CREATE TABLE p_linglot_weeks (
  class_id            TEXT NOT NULL,
  iso_week            TEXT NOT NULL,
  start_date          TEXT NOT NULL,
  plan_text           TEXT,
  supplementary_json  TEXT NOT NULL DEFAULT '[]',
  plan_approved_by    TEXT,
  plan_posted_at      TEXT,
  posted_by_person    TEXT,
  posted_by_person_at TEXT,
  status              TEXT NOT NULL DEFAULT 'drafting',
  updated_at          TEXT NOT NULL,
  updated_by          TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (class_id, iso_week)
);

-- Homework of a week. subject_key is the session id, else the title: one assignment per (class, week, kind, subject).
CREATE TABLE p_linglot_assignments (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL,
  iso_week    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  due_at      TEXT NOT NULL,
  session_id  TEXT,
  subject_key TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (class_id, iso_week, kind, subject_key)
);

-- Working hours of a staff member (HH:mm, Vietnam time).
CREATE TABLE p_linglot_staff_hours (
  person_id  TEXT PRIMARY KEY,
  from_hm    TEXT NOT NULL,
  to_hm      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

-- Facts for BQL about a step done late or not at all. Never an amount.
CREATE TABLE p_linglot_lapses (
  id             TEXT PRIMARY KEY,
  person_id      TEXT NOT NULL,
  class_id       TEXT,
  rule           TEXT NOT NULL,
  subject_key    TEXT NOT NULL,
  evidence       TEXT NOT NULL DEFAULT '',
  covered_by_bot INTEGER NOT NULL DEFAULT 0,
  shadow         INTEGER NOT NULL DEFAULT 0,
  observed_at    TEXT NOT NULL,
  UNIQUE (rule, person_id, subject_key)
);
CREATE INDEX p_linglot_lapses_observed ON p_linglot_lapses (observed_at);

-- Writes to class sheets: drafts (shadow), queued after a failure, done.
CREATE TABLE p_linglot_sheet_writes (
  id           TEXT PRIMARY KEY,
  class_id     TEXT NOT NULL,
  sheet_id     TEXT NOT NULL DEFAULT '',
  tab          TEXT NOT NULL,
  header       TEXT NOT NULL,
  feature      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  state        TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX p_linglot_sheet_writes_key ON p_linglot_sheet_writes (class_id, tab, header);
CREATE INDEX p_linglot_sheet_writes_state ON p_linglot_sheet_writes (state, created_at);

-- Every cell the bot wrote and the value it wrote, so a person's later edit is recognised and kept.
CREATE TABLE p_linglot_sheet_cells (
  sheet_id   TEXT NOT NULL,
  tab        TEXT NOT NULL,
  a1         TEXT NOT NULL,
  class_id   TEXT NOT NULL,
  value      TEXT NOT NULL,
  written_at TEXT NOT NULL,
  PRIMARY KEY (sheet_id, tab, a1)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "004_staff_reach",
    sql: `
-- Staff the bot could not reach by direct message: a DM failed in the last 7 days and none went through since.
-- Rewritten as a whole by the staff feature's daily check; the morning digest reads it.
CREATE TABLE p_linglot_staff_reach (
  person_id         TEXT PRIMARY KEY,
  unreachable_since TEXT NOT NULL,
  checked_at        TEXT NOT NULL
);
`,
  },
  {
    owner: "pack:linglot",
    id: "005_tracking",
    sql: `
-- Homework received from a student (Phase 2). for_week is the week the work was for; iso_week the week it counts in
-- (work received after that week closed, Sunday 21:00, counts in a later week). One row per source message.
CREATE TABLE p_linglot_submissions (
  id              TEXT PRIMARY KEY,
  student_id      TEXT NOT NULL,
  class_id        TEXT NOT NULL,
  for_week        TEXT NOT NULL,
  iso_week        TEXT NOT NULL,
  assignment_id   TEXT,
  media_json      TEXT NOT NULL DEFAULT '[]',
  received_at     TEXT NOT NULL,
  source_msg_id   TEXT NOT NULL UNIQUE,
  classified_by   TEXT NOT NULL,
  confidence      REAL NOT NULL,
  late            INTEGER NOT NULL DEFAULT 0,
  on_time_by      TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX p_linglot_submissions_week ON p_linglot_submissions (class_id, iso_week);
CREATE INDEX p_linglot_submissions_student ON p_linglot_submissions (student_id, received_at);

-- A later due time a GV or TA gave one student for one assignment. The latest one counts.
CREATE TABLE p_linglot_extensions (
  student_id    TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  due_at        TEXT NOT NULL,
  given_by      TEXT NOT NULL,
  given_at      TEXT NOT NULL,
  PRIMARY KEY (student_id, assignment_id)
);

-- Scores of a week, one per student, kind and assignment ('' when none). correct/assigned keep the real numbers.
CREATE TABLE p_linglot_scores (
  class_id      TEXT NOT NULL,
  iso_week      TEXT NOT NULL,
  student_id    TEXT NOT NULL,
  kind          TEXT NOT NULL,
  assignment_id TEXT NOT NULL DEFAULT '',
  value         REAL,
  level         TEXT,
  correct       INTEGER,
  assigned      INTEGER,
  remark        TEXT,
  source        TEXT NOT NULL,
  reviewed_by   TEXT,
  returned_at   TEXT,
  recorded_at   TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week, student_id, kind, assignment_id)
);

-- Nudges for a student are paused until this time (sick, travelling, an excuse).
CREATE TABLE p_linglot_pauses (
  student_id TEXT PRIMARY KEY,
  until      TEXT NOT NULL,
  paused_by  TEXT NOT NULL,
  reason     TEXT NOT NULL DEFAULT '',
  paused_at  TEXT NOT NULL
);

-- What families told Vinh (absence, excuse, extension request, dispute, question) and leads from strangers.
CREATE TABLE p_linglot_notices (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  thread_id     TEXT NOT NULL,
  student_id    TEXT,
  class_id      TEXT,
  sender_id     TEXT,
  text          TEXT NOT NULL,
  at            TEXT NOT NULL,
  source_msg_id TEXT UNIQUE
);
CREATE INDEX p_linglot_notices_at ON p_linglot_notices (at);
CREATE INDEX p_linglot_notices_student ON p_linglot_notices (student_id, at);
`,
  },
  {
    owner: "pack:linglot",
    id: "006_grading",
    sql: `
-- Answer keys (Phase 3): one row per version of a book page's key. A fix makes a new version; the old one is kept
-- (state 'replaced') so gradings made with it keep it. items_json: [{ exercise, item, answers[], points?, note?, excluded? }].
CREATE TABLE p_linglot_answer_keys (
  id              TEXT PRIMARY KEY,
  book_id         TEXT NOT NULL,
  page            INTEGER NOT NULL,
  version         INTEGER NOT NULL,
  state           TEXT NOT NULL,
  items_json      TEXT NOT NULL,
  from_media_hash TEXT,
  drafted_by      TEXT NOT NULL,
  drafted_at      TEXT NOT NULL,
  approved_by     TEXT,
  approved_at     TEXT,
  replaces_id     TEXT,
  UNIQUE (book_id, page, version)
);

-- The book a class works from, when a GV named it (the setting answer-keys.books comes first for that class).
CREATE TABLE p_linglot_class_books (
  class_id TEXT PRIMARY KEY,
  book_id  TEXT NOT NULL,
  set_by   TEXT NOT NULL,
  set_at   TEXT NOT NULL
);

-- A class's batch of gradings for the GV, per week. One open batch per class and week at a time.
CREATE TABLE p_linglot_grading_batches (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL,
  iso_week    TEXT NOT NULL,
  state       TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX p_linglot_grading_batches_week ON p_linglot_grading_batches (class_id, iso_week, state);

-- The bot's grading of one submission with given key versions. bot_score is the first score (agreement is measured
-- against it); score the current one; score_override a GV's own score. bot_score and score are NULL while no item is
-- graded (every item unsure or excluded): such work has no score, never 0.
CREATE TABLE p_linglot_gradings (
  id                TEXT PRIMARY KEY,
  submission_id     TEXT NOT NULL,
  student_id        TEXT NOT NULL,
  class_id          TEXT NOT NULL,
  iso_week          TEXT NOT NULL,
  level             TEXT,
  batch_id          TEXT NOT NULL,
  state             TEXT NOT NULL,
  pages_json        TEXT NOT NULL,
  key_versions_json TEXT NOT NULL,
  late              INTEGER NOT NULL DEFAULT 0,
  bot_score         REAL,
  score             REAL,
  score_override    REAL,
  comment_json      TEXT NOT NULL,
  comment_by        TEXT,
  approved_by       TEXT,
  approved_at       TEXT,
  returned_at       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX p_linglot_gradings_submission ON p_linglot_gradings (submission_id);
CREATE INDEX p_linglot_gradings_batch ON p_linglot_gradings (batch_id);
CREATE INDEX p_linglot_gradings_week ON p_linglot_gradings (class_id, iso_week);

-- Where a GV's decision differs from the bot's: one row per item (kind 'item') and one per grading for a score of the
-- GV's own (kind 'score', exercise and item ''). A row whose verdict is set back to the bot's is removed. score_delta is NULL when
-- either score is absent (no item graded).
CREATE TABLE p_linglot_disagreements (
  grading_id  TEXT NOT NULL,
  class_id    TEXT NOT NULL,
  level       TEXT,
  kind        TEXT NOT NULL,
  page_index  INTEGER NOT NULL DEFAULT 0,
  exercise    TEXT NOT NULL DEFAULT '',
  item        TEXT NOT NULL DEFAULT '',
  bot_verdict TEXT,
  gv_verdict  TEXT,
  score_delta REAL,
  by          TEXT NOT NULL,
  at          TEXT NOT NULL,
  PRIMARY KEY (grading_id, kind, page_index, exercise, item)
);
CREATE INDEX p_linglot_disagreements_at ON p_linglot_disagreements (at);

-- The student whose work the GV grades by hand in a class's week (Điều 7.4). Filled by Phase 4's gv-rotation.
CREATE TABLE p_linglot_rotation (
  class_id   TEXT NOT NULL,
  iso_week   TEXT NOT NULL,
  student_id TEXT NOT NULL,
  set_by     TEXT NOT NULL,
  set_at     TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "007_grading_eval",
    sql: `
-- The latest eval-set result of each level (Phase 3, Task 9), written by the grading-eval command on the machine. A level
-- stays drafting (graded silently) until its result reaches the grading.gate settings. Numbers only: no photo, name or answer.
CREATE TABLE p_linglot_grading_eval (
  level         TEXT PRIMARY KEY,
  pages         INTEGER NOT NULL,
  items         INTEGER NOT NULL,
  items_agreed  INTEGER NOT NULL,
  scored        INTEGER NOT NULL,
  scores_agreed INTEGER NOT NULL,
  run_at        TEXT NOT NULL
);
`,
  },
  {
    owner: "pack:linglot",
    id: "008_oversight",
    sql: `
-- Risk flags (Phase 4): facts about a student that staff should look at, with the article and dated evidence. Never a
-- label. state: open, reminded (the GV said they reminded the student), escalated (told again to the GV and BQL),
-- closed. One open flag per student, type and shadow at a time. A shadow flag is kept out of counts and reports.
CREATE TABLE p_linglot_flags (
  id            TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  type          TEXT NOT NULL,
  rule          TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  state         TEXT NOT NULL DEFAULT 'open',
  shadow        INTEGER NOT NULL DEFAULT 0,
  raised_at     TEXT NOT NULL,
  reminded_by   TEXT,
  reminded_at   TEXT,
  escalated_at  TEXT,
  closed_by     TEXT,
  closed_at     TEXT,
  close_reason  TEXT
);
CREATE UNIQUE INDEX p_linglot_flags_open ON p_linglot_flags (student_id, type, shadow) WHERE closed_at IS NULL;
CREATE INDEX p_linglot_flags_class ON p_linglot_flags (class_id, closed_at);

-- An absence a person recorded for a student and a session (the GV's correction of a report, or one the report did not
-- name). Absences named in lesson reports are read from the reports themselves.
CREATE TABLE p_linglot_absences (
  session_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  class_id   TEXT NOT NULL,
  present    INTEGER NOT NULL DEFAULT 0,
  excused    INTEGER NOT NULL DEFAULT 0,
  set_by     TEXT NOT NULL,
  set_at     TEXT NOT NULL,
  PRIMARY KEY (session_id, student_id)
);

-- The kind of a lapse fact ("report-late", "zoom-link-late"…); NULL for facts recorded before Phase 4, whose kind is read
-- from the rule text.
ALTER TABLE p_linglot_lapses ADD COLUMN kind TEXT;

-- BQL's decision on a lapse fact: confirmed or dismissed, with the reason. A fact without a row is pending.
CREATE TABLE p_linglot_lapse_decisions (
  fact_id  TEXT PRIMARY KEY,
  decision TEXT NOT NULL,
  reason   TEXT NOT NULL DEFAULT '',
  "by"     TEXT NOT NULL,
  at       TEXT NOT NULL
);

-- What the management taught Vinh to answer ("ghi nhớ: …"): a scope (a class, a level, or every class when both are
-- NULL), an audience (family or staff only) and an optional end. A forgotten note is kept, never used again.
CREATE TABLE p_linglot_notes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  text         TEXT NOT NULL,
  class_id     TEXT,
  level        TEXT,
  audience     TEXT NOT NULL,
  expires_at   TEXT,
  "by"         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  forgotten_by TEXT,
  forgotten_at TEXT
);

-- The GV's turn of grading one student by hand (Điều 7.4): who marked it done and when.
ALTER TABLE p_linglot_rotation ADD COLUMN done_by TEXT;
ALTER TABLE p_linglot_rotation ADD COLUMN done_at TEXT;

-- A class's finished test cycle (Điều 8, 18): the midterm and final sessions and how many scores and comments were
-- entered, written once when the cycle ends.
CREATE TABLE p_linglot_test_cycles (
  class_id           TEXT NOT NULL,
  cycle              INTEGER NOT NULL,
  midterm_session_id TEXT,
  final_session_id   TEXT,
  students           INTEGER NOT NULL,
  midterm_scores     INTEGER NOT NULL DEFAULT 0,
  final_scores       INTEGER NOT NULL DEFAULT 0,
  comments           INTEGER NOT NULL DEFAULT 0,
  closed_at          TEXT NOT NULL,
  PRIMARY KEY (class_id, cycle)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "009_operations",
    sql: `
-- Every question and post put to the operations group by key, so the same thing is asked once. kind: 'note' (only said) or
-- 'post' (a message waiting for the management's approval).
CREATE TABLE p_linglot_operations (
  key        TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  feature    TEXT NOT NULL,
  class_id   TEXT,
  outbox_id  TEXT,
  ask_id     TEXT,
  created_at TEXT NOT NULL
);

-- How a staff member is called ("cô Lan"), as the management wrote it when giving them a class.
CREATE TABLE p_linglot_staff_names (
  person_id TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  title     TEXT,
  set_by    TEXT NOT NULL,
  set_at    TEXT NOT NULL
);

-- What a class's teacher was asked to do, and how far the follow-up has come. every_min: repeat until done.
CREATE TABLE p_linglot_teacher_tasks (
  key           TEXT PRIMARY KEY,
  class_id      TEXT NOT NULL,
  person_id     TEXT,
  text_json     TEXT NOT NULL,
  every_min     INTEGER,
  opened_at     TEXT NOT NULL,
  acked_at      TEXT,
  acked_by      TEXT,
  seen_asked_at TEXT,
  reminded_at   TEXT,
  escalated_at  TEXT,
  done_at       TEXT
);
CREATE INDEX p_linglot_teacher_tasks_open ON p_linglot_teacher_tasks (done_at, class_id);

-- The messages sent about a task, so a heart on any of them counts.
CREATE TABLE p_linglot_teacher_task_msgs (
  outbox_id TEXT PRIMARY KEY,
  key       TEXT NOT NULL
);
CREATE INDEX p_linglot_teacher_task_msgs_key ON p_linglot_teacher_task_msgs (key);

-- "Em nộp rồi" for work done on a site: stops the questions, never a mark.
CREATE TABLE p_linglot_claims (
  student_id    TEXT NOT NULL,
  class_id      TEXT NOT NULL,
  iso_week      TEXT NOT NULL,
  kind          TEXT NOT NULL,
  day           TEXT NOT NULL,
  source_msg_id TEXT NOT NULL,
  at            TEXT NOT NULL,
  PRIMARY KEY (student_id, kind, day)
);
CREATE INDEX p_linglot_claims_week ON p_linglot_claims (class_id, iso_week);

-- The latest results of a class's week sent from K12 or the LINGLOT web page (source 'k12' or 'web').
CREATE TABLE p_linglot_imports (
  class_id      TEXT NOT NULL,
  iso_week      TEXT NOT NULL,
  source        TEXT NOT NULL,
  "by"          TEXT NOT NULL,
  at            TEXT NOT NULL,
  rows_read     INTEGER NOT NULL DEFAULT 0,
  unplaced_json TEXT NOT NULL DEFAULT '[]',
  late          INTEGER NOT NULL DEFAULT 0,
  complete      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (class_id, iso_week, source)
);

-- Make-up lessons after two lessons missed in a row: proposed, ordered by the management, given by the teacher.
CREATE TABLE p_linglot_makeups (
  id              TEXT PRIMARY KEY,
  student_id      TEXT NOT NULL,
  class_id        TEXT NOT NULL,
  last_session_id TEXT NOT NULL,
  missed_json     TEXT NOT NULL,
  proposed        INTEGER NOT NULL,
  state           TEXT NOT NULL DEFAULT 'asked',
  ordered         INTEGER,
  decided_by      TEXT,
  decided_at      TEXT,
  given_json      TEXT NOT NULL DEFAULT '[]',
  asked_at        TEXT NOT NULL,
  reminded_at     TEXT,
  UNIQUE (student_id, last_session_id)
);
CREATE INDEX p_linglot_makeups_state ON p_linglot_makeups (state, class_id);

-- When a class sits its midterm and final, as its plan or a teacher said.
CREATE TABLE p_linglot_exams (
  class_id TEXT NOT NULL,
  cycle    INTEGER NOT NULL,
  kind     TEXT NOT NULL,
  date     TEXT NOT NULL,
  n        INTEGER,
  source   TEXT NOT NULL,
  set_by   TEXT NOT NULL,
  set_at   TEXT NOT NULL,
  PRIMARY KEY (class_id, cycle, kind)
);

-- What looked wrong in a class's file, each said once to its teachers.
CREATE TABLE p_linglot_sheet_problems (
  class_id  TEXT NOT NULL,
  key       TEXT NOT NULL,
  text_json TEXT NOT NULL,
  noted_at  TEXT NOT NULL,
  said_at   TEXT,
  PRIMARY KEY (class_id, key)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "010_plan_days",
    sql: `
-- The lessons the plan in a class's file gives a day: lessons_json is [{"start":"20:00","n":16}], [] for a day without one.
-- A day with a row follows the plan; any other day follows the class's timetable.
CREATE TABLE p_linglot_plan_days (
  class_id     TEXT NOT NULL,
  date         TEXT NOT NULL,
  lessons_json TEXT NOT NULL,
  set_at       TEXT NOT NULL,
  PRIMARY KEY (class_id, date)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "011_no_key",
    sql: `
-- Book pages a teacher or the management said have no answer key: Vinh solves them himself.
CREATE TABLE p_linglot_no_keys (
  book_id TEXT NOT NULL,
  page    INTEGER NOT NULL,
  said_by TEXT NOT NULL,
  at      TEXT NOT NULL,
  PRIMARY KEY (book_id, page)
);

-- The provisional keys he solved, apart from the teachers' keys. cut 1: made from a photo that did not show the whole page.
CREATE TABLE p_linglot_solved_keys (
  id         TEXT PRIMARY KEY,
  book_id    TEXT NOT NULL,
  page       INTEGER NOT NULL,
  version    INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  cut        INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (book_id, page, version)
);

-- The classes whose teachers were shown the answers he solved for a page: shown once.
CREATE TABLE p_linglot_solved_told (
  class_id TEXT NOT NULL,
  book_id  TEXT NOT NULL,
  page     INTEGER NOT NULL,
  at       TEXT NOT NULL,
  PRIMARY KEY (class_id, book_id, page)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "012_day_words",
    sql: `
-- What somebody said in the chat about the lessons of one day: it counts over the plan in the class's file, the timetable and a
-- break. texts_json: what the day's cell in the file said then, and what Vinh wrote there himself; while the cell says one of
-- these the word holds, and once a person has changed it since, their cell counts (said_by "file").
CREATE TABLE p_linglot_day_words (
  class_id     TEXT NOT NULL,
  date         TEXT NOT NULL,
  lessons_json TEXT NOT NULL,
  texts_json   TEXT NOT NULL DEFAULT '[]',
  reason       TEXT NOT NULL DEFAULT '',
  said_by      TEXT NOT NULL,
  said_at      TEXT NOT NULL,
  -- 1: the day's cell in the file is still to be made to say so; 0: it is left as it is (the feature was switched off).
  to_file      INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (class_id, date)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "013_notice_days",
    sql: `
-- The days an absence told ahead is for ("thứ 7 cháu nghỉ"), yyyy-mm-dd; null when the family named none: the day it was told.
ALTER TABLE p_linglot_notices ADD COLUMN from_day TEXT;
ALTER TABLE p_linglot_notices ADD COLUMN to_day TEXT;
`,
  },
  {
    owner: "pack:linglot",
    id: "014_group_members",
    sql: `
-- Who is in a Zalo group, from the lists Zalo gave anyway (the account itself left out). name: as shown there, once it was read.
CREATE TABLE p_linglot_group_members (
  group_id  TEXT NOT NULL,
  person_id TEXT NOT NULL,
  name      TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (group_id, person_id)
);
CREATE INDEX p_linglot_group_members_person ON p_linglot_group_members (person_id);

-- What Vinh worked out about a class himself (gvId, ta, startDate), so a new file replaces it. value '': a person said it, and he
-- leaves it alone from then on.
CREATE TABLE p_linglot_worked_out (
  class_id TEXT NOT NULL,
  field    TEXT NOT NULL,
  value    TEXT NOT NULL,
  PRIMARY KEY (class_id, field)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "015_library",
    sql: `
-- The centre's books, sent once as a file and kept page by page (data/media/kept/books/<id>/). state: new, reading, ready, failed.
CREATE TABLE p_linglot_library (
  id        TEXT PRIMARY KEY,
  book_id   TEXT NOT NULL,
  title     TEXT NOT NULL,
  by_id     TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  file_json TEXT NOT NULL,
  state     TEXT NOT NULL,
  sheets    INTEGER NOT NULL DEFAULT 0,
  at        TEXT NOT NULL
);

-- The pictures of a book's file, in order, and the page numbers read on each (null: not read yet).
CREATE TABLE p_linglot_library_sheets (
  library_id   TEXT NOT NULL,
  idx          INTEGER NOT NULL,
  numbers_json TEXT,
  PRIMARY KEY (library_id, idx)
);

-- Which picture each printed page is on.
CREATE TABLE p_linglot_library_pages (
  library_id TEXT NOT NULL,
  page       INTEGER NOT NULL,
  idx        INTEGER NOT NULL,
  PRIMARY KEY (library_id, page)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "016_library_note",
    sql: `
-- Why a book could not be kept, in both languages ({vi, en}), for the dashboard's page.
ALTER TABLE p_linglot_library ADD COLUMN note_json TEXT;
`,
  },
  {
    owner: "pack:linglot",
    id: "017_library_answers",
    sql: `
-- What each picture of a kept book is: its unit, the student's book page a teacher's book shows on it, the
-- instructions of its exercises, and whose answers it prints
-- ("workbook" or "student", with the units of a workbook's key).
CREATE TABLE p_linglot_library_about (
  library_id        TEXT NOT NULL,
  idx               INTEGER NOT NULL,
  unit              TEXT,
  shows             INTEGER,
  answers           TEXT,
  tasks             TEXT NOT NULL,
  answer_units_json TEXT NOT NULL,
  PRIMARY KEY (library_id, idx)
);

-- The answers a kept book prints for one page of questions, copied once (none: no items), and the title of the book they are printed in.
CREATE TABLE p_linglot_library_keys (
  library_id TEXT NOT NULL,
  idx        INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  title      TEXT NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (library_id, idx)
);
`,
  },
  {
    owner: "pack:linglot",
    id: "018_work_without_place",
    sql: `
-- Work whose homework the class's plan no longer has is work without a place, not work nobody sees.
UPDATE p_linglot_submissions SET assignment_id = NULL WHERE assignment_id IS NOT NULL AND assignment_id NOT IN (SELECT id FROM p_linglot_assignments);
`,
  },
  {
    owner: "pack:linglot",
    id: "019_message_of_many_tasks",
    sql: `
-- One message may ask for several things (one line about three students' marked work); p_linglot_teacher_task_msgs held only one of them.
CREATE TABLE p_linglot_teacher_task_links (
  outbox_id TEXT NOT NULL,
  key       TEXT NOT NULL,
  PRIMARY KEY (outbox_id, key)
);
CREATE INDEX p_linglot_teacher_task_links_key ON p_linglot_teacher_task_links (key);
INSERT INTO p_linglot_teacher_task_links (outbox_id, key) SELECT outbox_id, key FROM p_linglot_teacher_task_msgs;
`,
  },
  {
    owner: "pack:linglot",
    id: "020_plan_days_off",
    sql: `
-- 1: by the plan in its file the class is free that day (a holiday, or several days off in a row), so nobody is reminded. 0 also when only the day's lesson is called off.
ALTER TABLE p_linglot_plan_days ADD COLUMN off INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    owner: "pack:linglot",
    id: "021_no_result",
    sql: `
-- Who is on the site's list without a result, by kind of work: {"shadowing": [student ids]}. NULL: a list from before this was kept.
ALTER TABLE p_linglot_imports ADD COLUMN none_json TEXT;
`,
  },
  {
    owner: "pack:linglot",
    id: "022_homework_site",
    sql: `
-- What the homework site said last: the homework given there, class by class. Written anew each time it answers; nobody edits it here.
CREATE TABLE p_linglot_site_homework (
  id       TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  title    TEXT NOT NULL,
  due_at   TEXT NOT NULL
);
CREATE INDEX p_linglot_site_homework_week ON p_linglot_site_homework (class_id, iso_week);

-- Whom a homework there is for.
CREATE TABLE p_linglot_site_students (
  homework_id TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  PRIMARY KEY (homework_id, student_id)
);

-- When the site last answered.
CREATE TABLE p_linglot_site_answers (
  site TEXT PRIMARY KEY,
  at   TEXT NOT NULL
);
`,
  },
  {
    owner: "pack:linglot",
    id: "023_homework_site_standing",
    sql: `
-- How far everybody is with it, as the site said last: "new", "doing" or "handed", the answers given so far, the scores of the first and the last try, late, minutes at it.
ALTER TABLE p_linglot_site_homework ADD COLUMN questions INTEGER NOT NULL DEFAULT 0;
ALTER TABLE p_linglot_site_students ADD COLUMN state TEXT NOT NULL DEFAULT 'new';
ALTER TABLE p_linglot_site_students ADD COLUMN done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE p_linglot_site_students ADD COLUMN first REAL;
ALTER TABLE p_linglot_site_students ADD COLUMN last REAL;
ALTER TABLE p_linglot_site_students ADD COLUMN late INTEGER NOT NULL DEFAULT 0;
ALTER TABLE p_linglot_site_students ADD COLUMN minutes INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    owner: "pack:linglot",
    id: "024_no_marking",
    sql: `
-- He marks no work. What he had asked for it is over: the teachers' tasks (a key to send, marked work to pass on), a key that waits for a yes,
-- and the messages about it that have not gone out.
UPDATE p_linglot_teacher_tasks SET done_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE done_at IS NULL AND (key LIKE 'grading:%' OR key LIKE 'answer-keys:%');
UPDATE asks SET state = 'rejected', answer_text = 'withdrawn', notified = 1, resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE state = 'open' AND (json_extract(on_resolved_json, '$.action') LIKE 'key.%' OR json_extract(on_resolved_json, '$.action') LIKE 'grading.%');
UPDATE outbox SET state = 'cancelled', reason = 'no marking', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE state = 'queued' AND feature IN ('grading', 'answer-keys');
`,
  },
];
