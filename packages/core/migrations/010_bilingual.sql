-- The English side of texts people read (Task 32c): an alert's title and detail, and an ask's question. Rows written
-- before this migration have no English and show their Vietnamese text in every language.
ALTER TABLE alerts ADD COLUMN title_en TEXT NOT NULL DEFAULT '';
ALTER TABLE alerts ADD COLUMN detail_en TEXT NOT NULL DEFAULT '';
ALTER TABLE asks ADD COLUMN text_en TEXT NOT NULL DEFAULT '';
