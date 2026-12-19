import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_teacher_watch_). Kept in code so the single-file release bundle carries them. */
export const teacherWatchMigrations: Migration[] = [
  {
    owner: "teacher-watch",
    id: "001_init",
    sql: `
-- The step ledger (StepLedger): one row per time-relative step, so a restart never runs a step twice.
CREATE TABLE f_teacher_watch_steps (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);
-- The first Zoom link seen for a session: who posted it (a staff member, or "bot" for the class's fixed link), when, which message.
CREATE TABLE f_teacher_watch_links (
  session_id TEXT PRIMARY KEY,
  "by"       TEXT NOT NULL,
  at         TEXT NOT NULL,
  msg_id     TEXT
);
`,
  },
];
