-- Whether the account may write in a family's group (a private or 1-1 group): off until the management says the family was
-- told about Vinh. Valid only for the subject (student) it was said about: a group given to another student is off again.
CREATE TABLE dir_group_voice (
  group_zalo_id TEXT PRIMARY KEY,
  subject_id    TEXT NOT NULL DEFAULT '',
  voice         INTEGER NOT NULL DEFAULT 0,
  set_by        TEXT NOT NULL,
  set_at        TEXT NOT NULL
);
