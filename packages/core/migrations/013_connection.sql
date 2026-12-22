-- When the bot was last connected to Zalo ("last-connected"), and since when messages may have been missed ("missed-since",
-- only while they have not been read back).
CREATE TABLE connection_state (
  key TEXT PRIMARY KEY,
  at  TEXT NOT NULL
);
