import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_results_import_). Kept in code so the single-file release bundle carries them. */
export const resultsImportMigrations: Migration[] = [
  {
    owner: "results-import",
    id: "001_init",
    sql: `
-- One row per time Vinh asked for results: its week, which sources are still wanted, and how far the reminders went.
-- state: open (reminding), done (everything asked for arrived), gave-up (the time ran out).
CREATE TABLE f_results_import_asks (
  key             TEXT PRIMARY KEY,
  iso_week        TEXT NOT NULL,
  wave            TEXT NOT NULL,
  asked_sources   TEXT NOT NULL,
  open_sources    TEXT NOT NULL,
  started_at      TEXT NOT NULL,
  last_at         TEXT NOT NULL,
  reminders       INTEGER NOT NULL DEFAULT 0,
  owner_told      INTEGER NOT NULL DEFAULT 0,
  state           TEXT NOT NULL
);
CREATE INDEX f_results_import_asks_state ON f_results_import_asks (state, started_at);

-- What staff sent to the operations group, waiting to be read. state: open, working (claimed: a crash never reads it twice),
-- waiting (K12 or web not clear: a later "k12" or "web" from the same person goes in hint_source and reopens it), done.
CREATE TABLE f_results_import_inbox (
  msg_id           TEXT PRIMARY KEY,
  thread_id        TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  text             TEXT NOT NULL,
  attachments_json TEXT NOT NULL,
  at               TEXT NOT NULL,
  state            TEXT NOT NULL,
  hint_source      TEXT,
  outcome          TEXT,
  worked_at        TEXT
);
CREATE INDEX f_results_import_inbox_state ON f_results_import_inbox (state, at);

-- The children seen on a class's list for a week and source, with or without a result: when all of the class are here the list was whole.
CREATE TABLE f_results_import_seen (
  class_id   TEXT NOT NULL,
  iso_week   TEXT NOT NULL,
  source     TEXT NOT NULL,
  student_id TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week, source, student_id)
);
`,
  },
  {
    owner: "results-import",
    id: "002_unplaced",
    sql: `
-- Lines of a list whose name he could not place, as read (an ImportRow without its hand-in time): they count as soon as he knows who it is.
CREATE TABLE f_results_import_unplaced (
  class_id TEXT NOT NULL,
  iso_week TEXT NOT NULL,
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  row_json TEXT NOT NULL,
  sent_by TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week, source, name)
);

-- K12's lists of the week that ended on 27/12/2026 came after Sunday 20:00 and were put aside, because they show no hand-in times. They are
-- read once more. The report of each was already sent, so nothing is said a second time.
UPDATE f_results_import_inbox SET state = 'open', outcome = NULL WHERE state = 'done' AND outcome = 'read' AND attachments_json <> '[]'
  AND at >= '2026-12-27T13:00:00.000Z' AND at < '2026-12-27T17:00:00.000Z';
`,
  },
  {
    owner: "results-import",
    id: "003_once_more",
    sql: `
-- The same lists again: the first time the figures of their lines were lost. Again nothing is said a second time.
UPDATE f_results_import_inbox SET state = 'open', outcome = NULL WHERE state = 'done' AND outcome = 'read' AND attachments_json <> '[]'
  AND at >= '2026-12-27T13:00:00.000Z' AND at < '2026-12-27T17:00:00.000Z';
`,
  },
  {
    owner: "results-import",
    id: "004_last_list",
    sql: `
-- One of them (21:18) lost its figures again.
UPDATE f_results_import_inbox SET state = 'open', outcome = NULL WHERE state = 'done' AND outcome = 'read' AND attachments_json <> '[]'
  AND at >= '2026-12-27T14:18:00.000Z' AND at < '2026-12-27T14:19:00.000Z';
`,
  },
  {
    owner: "results-import",
    id: "005_last_list_class",
    sql: `
-- This time the page's class code was lost, so its lines went to no class.
UPDATE f_results_import_inbox SET state = 'open', outcome = NULL WHERE state = 'done' AND outcome = 'read' AND attachments_json <> '[]'
  AND at >= '2026-12-27T14:18:00.000Z' AND at < '2026-12-27T14:19:00.000Z';
`,
  },
];
