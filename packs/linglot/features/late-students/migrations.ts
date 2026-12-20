import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_late_students_). Kept in code so the single-file release bundle carries them. */
export const lateStudentsMigrations: Migration[] = [
  {
    owner: "late-students",
    id: "001_init",
    sql: `
-- One row per child per lesson day that was told (key = class:date:student), so a child is written to at most once a day.
CREATE TABLE f_late_students_watch (
  "key"       TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  group_id    TEXT NOT NULL,
  name        TEXT NOT NULL,
  notified_at TEXT NOT NULL,
  ends_at     TEXT NOT NULL,
  state       TEXT NOT NULL,
  note        TEXT,
  at          TEXT NOT NULL
);
CREATE INDEX f_late_students_watch_open ON f_late_students_watch (state, group_id);
-- The lesson room link a staff member posted in a class's main group, newest last.
CREATE TABLE f_late_students_links (
  msg_id   TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  day      TEXT NOT NULL,
  url      TEXT NOT NULL,
  "by"     TEXT NOT NULL,
  at       TEXT NOT NULL
);
CREATE INDEX f_late_students_links_day ON f_late_students_links (class_id, day);
-- Questions put to a class's teacher group (an unsure name, a missing link), each once.
CREATE TABLE f_late_students_asks (
  "key"      TEXT PRIMARY KEY,
  class_id   TEXT NOT NULL,
  group_id   TEXT NOT NULL,
  kind       TEXT NOT NULL,
  options    TEXT NOT NULL,
  at         TEXT NOT NULL,
  answered   INTEGER NOT NULL DEFAULT 0
);
-- A message that was read, so a repeat of the event does nothing.
CREATE TABLE f_late_students_seen (
  msg_id TEXT PRIMARY KEY,
  at     TEXT NOT NULL
);
`,
  },
];
