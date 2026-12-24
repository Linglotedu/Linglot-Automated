import type { Migration } from "@linglot/core";

/** The notebook's tables (prefix f_notebook_). Kept in code so the single-file release bundle carries them. */
export const notebookMigrations: Migration[] = [
  {
    owner: "notebook",
    id: "001_init",
    sql: `
-- Questions Vinh asked someone, one row per key. queued (waits for the next minute that is not night), open, answered,
-- cancelled, draft (trial mode: only a draft was made, nobody saw it).
CREATE TABLE f_notebook_questions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  "key"          TEXT NOT NULL UNIQUE,
  to_kind        TEXT NOT NULL,
  thread_id      TEXT NOT NULL,
  thread_kind    TEXT NOT NULL,
  person_id      TEXT,
  class_id       TEXT,
  text_json      TEXT NOT NULL,
  on_answer_json TEXT,
  report_json    TEXT,
  state          TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  asked_at       TEXT,
  last_at        TEXT,
  follow_ups     INTEGER NOT NULL DEFAULT 0,
  escalated_at   TEXT,
  answer         TEXT,
  answered_by    TEXT,
  answered_at    TEXT
);
CREATE INDEX f_notebook_questions_state ON f_notebook_questions (state, thread_id);

-- What Vinh remembers: how to work (rule), what helps him talk to someone (person), corrections (lesson), and a short
-- summary per thread (thread). Scope: a class, a person, a student, a thread, or the whole centre (all four empty).
CREATE TABLE f_notebook_memories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,
  class_id    TEXT,
  person_id   TEXT,
  student_id  TEXT,
  thread_id   TEXT,
  text        TEXT NOT NULL,
  value_json  TEXT,
  family_ok   INTEGER NOT NULL DEFAULT 0,
  by_id       TEXT NOT NULL,
  by_role     TEXT NOT NULL,
  at          TEXT NOT NULL,
  until_at    TEXT,
  source_thread TEXT,
  replaced_by INTEGER,
  ended_at    TEXT,
  ended_by    TEXT
);
CREATE INDEX f_notebook_memories_live ON f_notebook_memories (ended_at, kind);

-- What Vinh could not do or got wrong, for a person to look at later; the same wish again only raises times.
CREATE TABLE f_notebook_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  what       TEXT NOT NULL,
  instead    TEXT NOT NULL DEFAULT '',
  excerpt    TEXT NOT NULL DEFAULT '',
  class_id   TEXT,
  times      INTEGER NOT NULL DEFAULT 1,
  status     TEXT NOT NULL DEFAULT 'new',
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_at    TEXT NOT NULL
);
-- Who asked for it and where, so they can be told once when it is done (tell: due, then told).
CREATE TABLE f_notebook_note_people (
  note_id   INTEGER NOT NULL,
  person_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  at        TEXT NOT NULL,
  tell      TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (note_id, person_id)
);
`,
  },
  {
    owner: "notebook",
    id: "002_reminders",
    sql: `
-- What a colleague asked to be reminded of: sent once at next_at in the thread it was asked in, then again for a repeated one.
CREATE TABLE f_notebook_reminders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id   TEXT NOT NULL,
  thread_kind TEXT NOT NULL,
  person_id   TEXT NOT NULL,
  by_id       TEXT NOT NULL,
  text        TEXT NOT NULL,
  next_at     TEXT NOT NULL,
  repeat      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  ended_at    TEXT
);
CREATE INDEX f_notebook_reminders_due ON f_notebook_reminders (ended_at, next_at);
`,
  },
  {
    owner: "notebook",
    id: "003_problem_list",
    sql: `
-- Which tool, class and reason a request failed for: the same ref is the same problem.
ALTER TABLE f_notebook_notes ADD COLUMN ref TEXT NOT NULL DEFAULT '';
-- Instructions and corrections he had made rules of by himself go to the list; a person decides which he follows.
INSERT INTO f_notebook_notes (kind, what, class_id, created_at, last_at)
  SELECT CASE kind WHEN 'lesson' THEN 'wrong-answer' ELSE 'rule' END, text, class_id, at, at FROM f_notebook_memories
  WHERE ended_at IS NULL AND (kind = 'lesson' OR (kind = 'rule' AND value_json IS NULL));
-- With them end the thread summaries and the requests that failed, which he read back as if they were facts.
UPDATE f_notebook_memories SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ended_by = 'problem-list'
  WHERE ended_at IS NULL AND (kind IN ('lesson', 'thread') OR (kind = 'rule' AND value_json IS NULL) OR value_json LIKE '%"waits"%');
`,
  },
];
