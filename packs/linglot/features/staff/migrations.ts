import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_staff_). Kept in code so the single-file release bundle carries them. */
export const staffMigrations: Migration[] = [
  {
    owner: "staff",
    id: "001_init",
    sql: `
-- A direct message to a staff member that failed or was skipped: one row per outbox message.
CREATE TABLE f_staff_dm_failures (
  outbox_id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  at        TEXT NOT NULL,
  reason    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX f_staff_dm_failures_person ON f_staff_dm_failures (person_id, at);
`,
  },
];
