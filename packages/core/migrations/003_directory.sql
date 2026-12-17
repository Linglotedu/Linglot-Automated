-- Directory: groups, per-group member roles and granted roles. Class and subject ids are opaque strings owned by packs.
CREATE TABLE dir_groups (
  zalo_id         TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  member_count    INTEGER NOT NULL DEFAULT 0,
  active          INTEGER NOT NULL DEFAULT 1,
  kind            TEXT NOT NULL DEFAULT 'unknown',
  class_id        TEXT,
  subject_id      TEXT,
  confidence      REAL NOT NULL DEFAULT 0,
  evidence_source TEXT NOT NULL DEFAULT '',
  evidence_detail TEXT NOT NULL DEFAULT '',
  evidence_at     TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX idx_dir_groups_class ON dir_groups (class_id);
CREATE TABLE dir_members (
  group_zalo_id   TEXT NOT NULL,
  person_zalo_id  TEXT NOT NULL,
  role            TEXT NOT NULL,
  subject_id      TEXT,
  confidence      REAL NOT NULL DEFAULT 0,
  evidence_source TEXT NOT NULL,
  evidence_detail TEXT NOT NULL DEFAULT '',
  evidence_at     TEXT NOT NULL,
  PRIMARY KEY (group_zalo_id, person_zalo_id)
);
CREATE TABLE dir_roles (
  person_zalo_id TEXT NOT NULL,
  role           TEXT NOT NULL,
  class_id       TEXT NOT NULL DEFAULT '',
  granted_at     TEXT NOT NULL,
  PRIMARY KEY (person_zalo_id, role, class_id)
);
