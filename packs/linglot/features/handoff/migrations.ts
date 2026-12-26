import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_handoff_). Kept in code so the single-file release bundle carries them. */
export const handoffMigrations: Migration[] = [
  {
    owner: "handoff",
    id: "001_init",
    sql: `
-- A family's message handed to a person: its code is #H<n>. The people asked first, and those it was passed on to when
-- nobody answered within the working time (asked once, escalated_at set before the send). Answered once: the answer is
-- relayed to the family's thread word for word.
CREATE TABLE f_handoff_cases (
  n              INTEGER PRIMARY KEY AUTOINCREMENT,
  -- watch:<msgId> or notice:<noticeId>: one case per source.
  source_key     TEXT NOT NULL UNIQUE,
  thread_id      TEXT NOT NULL,
  class_id       TEXT NOT NULL,
  student_id     TEXT,
  topic          TEXT NOT NULL,
  what_json      TEXT NOT NULL,
  -- The family's words as recorded (the notice, or the archive when its consent rules kept the text); null otherwise.
  text           TEXT,
  context_json   TEXT NOT NULL,
  -- When the family wrote.
  msg_at         TEXT NOT NULL,
  asked_json     TEXT NOT NULL,
  asked_at       TEXT NOT NULL,
  escalated_json TEXT,
  escalated_at   TEXT,
  state          TEXT NOT NULL,
  answered_by    TEXT,
  answer_text    TEXT,
  answered_at    TEXT
);
CREATE INDEX f_handoff_cases_state ON f_handoff_cases (state, escalated_at);
-- A family member's message in a confirmed family or class group that asks something (judged when it arrived; its text
-- is not kept here). Closed when staff, the person on the account or Vinh wrote in the thread after it; handed to a
-- person when nobody did within the working time.
CREATE TABLE f_handoff_waiting (
  msg_id     TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL,
  class_id   TEXT NOT NULL,
  student_id TEXT,
  sender_id  TEXT NOT NULL,
  at         TEXT NOT NULL,
  state      TEXT NOT NULL,
  closed_at  TEXT,
  case_n     INTEGER,
  -- The class's GV when it was handed off, for the morning message's count per GV.
  gv_id      TEXT
);
CREATE INDEX f_handoff_waiting_state ON f_handoff_waiting (state, at);
CREATE INDEX f_handoff_waiting_closed ON f_handoff_waiting (state, closed_at);
-- Strangers who wrote to the account by direct message (lead.notice): told one line once.
CREATE TABLE f_handoff_leads (
  person_id TEXT PRIMARY KEY,
  first_at  TEXT NOT NULL,
  told      INTEGER NOT NULL DEFAULT 0
);
`,
  },
  {
    owner: "handoff",
    id: "002_lines",
    sql: `
-- Lines a family writes one after another are one question: how often the people were told of it (0: not yet), when they are
-- told what is new, and which lines came after they were asked.
ALTER TABLE f_handoff_cases ADD COLUMN posts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE f_handoff_cases ADD COLUMN post_at TEXT;
ALTER TABLE f_handoff_cases ADD COLUMN new_text TEXT;
`,
  },
  {
    owner: "handoff",
    id: "003_reminded",
    sql: `
-- When the class's main teacher was reminded of a question nobody had answered (once; set before the send).
ALTER TABLE f_handoff_cases ADD COLUMN reminded_at TEXT;
`,
  },
];
