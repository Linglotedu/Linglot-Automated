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
];
