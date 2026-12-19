import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_classes_timetable_). Kept in code so the single-file release bundle carries them. */
export const timetableMigrations: Migration[] = [
  {
    owner: "classes-timetable",
    id: "001_init",
    sql: `
-- Remembered values: when the class sheets of the group registry were copied into the class table (once).
CREATE TABLE f_classes_timetable_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
];
