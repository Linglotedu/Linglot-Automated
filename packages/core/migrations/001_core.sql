-- Core schema, version 1. Later core migrations are added as 002_*.sql and so on; never edit this file.
CREATE TABLE settings_override (
  scope      TEXT NOT NULL,
  path       TEXT NOT NULL,
  class_id   TEXT NOT NULL DEFAULT '',
  value_json TEXT NOT NULL,
  set_by     TEXT NOT NULL,
  reason     TEXT NOT NULL,
  set_at     TEXT NOT NULL,
  PRIMARY KEY (scope, path, class_id)
);
