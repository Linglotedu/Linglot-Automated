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
];
