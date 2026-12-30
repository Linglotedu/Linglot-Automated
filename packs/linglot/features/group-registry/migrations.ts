import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_group_registry_). Kept in code so the single-file release bundle carries them. */
export const registryMigrations: Migration[] = [
  {
    owner: "group-registry",
    id: "001_init",
    sql: `
-- Groups whose student the rules could not settle. The number is the "#G" code people answer with.
CREATE TABLE f_group_registry_pending (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id            TEXT NOT NULL,
  class_id            TEXT NOT NULL,
  candidate_name      TEXT NOT NULL,
  proposed_student_id TEXT,
  proposed_score      REAL NOT NULL DEFAULT 0,
  rejected_json       TEXT NOT NULL DEFAULT '[]',
  state               TEXT NOT NULL DEFAULT 'open',
  last_asked_on       TEXT,
  created_at          TEXT NOT NULL,
  resolved_at         TEXT,
  resolved_by         TEXT
);
CREATE UNIQUE INDEX f_group_registry_pending_open ON f_group_registry_pending (group_id) WHERE state = 'open';
CREATE TABLE f_group_registry_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },  {
    owner: "group-registry",
    id: "002_item_kinds",
    sql: `
-- Kinds of question: student (who is it?), auto (a match the bot applied, waiting for a person), leaver, moved.
ALTER TABLE f_group_registry_pending ADD COLUMN kind TEXT NOT NULL DEFAULT 'student';
ALTER TABLE f_group_registry_pending ADD COLUMN detail_json TEXT NOT NULL DEFAULT '{}';
`,
  },
  {
    owner: "group-registry",
    id: "003_nobody_is_asked_who_somebody_is",
    sql: `
-- Whoever is no colleague in the group of one child is that family: nobody is asked whether parent or student any more.
UPDATE f_group_registry_pending SET state = 'closed' WHERE kind = 'person' AND state = 'open';
`,
  },
];
