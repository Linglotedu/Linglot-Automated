import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_family_qa_). Kept in code so the single-file release bundle carries them. */
export const familyQaMigrations: Migration[] = [
  {
    owner: "family-qa",
    id: "001_init",
    sql: `
-- The weeks whose stats reached the class's main group (event stats.posted): only their scores are told to families.
CREATE TABLE f_family_qa_stats_posted (
  class_id  TEXT NOT NULL,
  iso_week  TEXT NOT NULL,
  posted_by TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  PRIMARY KEY (class_id, iso_week)
);
`,
  },
];
