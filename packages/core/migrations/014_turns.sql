-- A turn of conversation, so that a wrong or slow answer can be explained: the message it answers, the version that ran, how long it
-- took, and what he did in order (`TurnStep`: names, endings and milliseconds, never what was said). What the tools were given and found
-- is in `audit`, each AI call in `ai_calls`, all under the same correlation_id.
ALTER TABLE intent_log ADD COLUMN msg_id TEXT;
ALTER TABLE intent_log ADD COLUMN version TEXT;
ALTER TABLE intent_log ADD COLUMN ms INTEGER;
ALTER TABLE intent_log ADD COLUMN steps_json TEXT;
