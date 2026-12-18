import type { Migration } from "@linglot/core";

/** The feature's tables (prefix f_control_room_). Kept in code so the single-file release bundle carries them. */
export const controlRoomMigrations: Migration[] = [
  {
    owner: "control-room",
    id: "001_init",
    sql: `
-- Remembered values: whether the first roles were granted, who joined the control room since the last digest.
CREATE TABLE f_control_room_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Broadcasts started from the control room, so progress is reported at half way and at the end (at most two replies).
CREATE TABLE f_control_room_broadcasts (
  broadcast_id  TEXT PRIMARY KEY,
  nonce         TEXT NOT NULL UNIQUE,
  reply_threads TEXT NOT NULL,
  half_sent     INTEGER NOT NULL DEFAULT 0,
  done_sent     INTEGER NOT NULL DEFAULT 0,
  failures      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);
-- Approved broadcasts that could not finish before quiet hours: held until the morning, then started by the progress job.
CREATE TABLE f_control_room_held (
  nonce      TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  release_at TEXT NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
`,
  },
];
