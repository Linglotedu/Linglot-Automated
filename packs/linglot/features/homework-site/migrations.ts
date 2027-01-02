import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_homework_site_). Kept in code so the single-file release bundle carries them. */
export const homeworkSiteMigrations: Migration[] = [
  {
    owner: "homework-site",
    id: "001_init",
    sql: `
-- A child's own link as it went into its family's group last: a fingerprint of it, never the link; the note he pinned there, if he ever did; and whether
-- that note has this link, or the group did not let him pin and it went as a message.
CREATE TABLE f_homework_site_links (
  thread_id  TEXT NOT NULL,
  student_id TEXT NOT NULL,
  link       TEXT NOT NULL,
  note_id    TEXT,
  pinned     INTEGER NOT NULL,
  at         TEXT NOT NULL,
  PRIMARY KEY (thread_id, student_id)
);
-- The links that are on their way: what was asked for together (request), who asked, and where they hear which groups did not let him pin (refused; null: not
-- known yet). A request is gone from here once all of it is through.
CREATE TABLE f_homework_site_sending (
  outbox_id  TEXT PRIMARY KEY,
  request    TEXT NOT NULL,
  student_id TEXT NOT NULL,
  link       TEXT NOT NULL,
  asker      TEXT NOT NULL,
  tell_in    TEXT NOT NULL,
  refused    INTEGER
);
`,
  },
];
