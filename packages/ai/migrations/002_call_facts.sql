-- What the provider counted and how long the call took. `input_tokens` is what is paid for, with the cached part at its lower price;
-- `prompt_tokens` is all of it, `cached_tokens` the part that came from the provider's cache.
ALTER TABLE ai_calls ADD COLUMN prompt_tokens INTEGER;
ALTER TABLE ai_calls ADD COLUMN cached_tokens INTEGER;
ALTER TABLE ai_calls ADD COLUMN ms INTEGER;
