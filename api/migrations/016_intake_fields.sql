SET LOCAL search_path TO fp, pg_catalog;

-- Existing forms keep the same required details until the site changes them.
ALTER TABLE site_forms
    ADD COLUMN name_rule text NOT NULL DEFAULT 'required' CHECK (name_rule IN ('required','optional','hidden')),
    ADD COLUMN phone_rule text NOT NULL DEFAULT 'required' CHECK (phone_rule IN ('required','optional','hidden')),
    ADD COLUMN instructions varchar(400) NOT NULL DEFAULT '',
    ADD CHECK (kind <> 'signup' OR (name_rule = 'required' AND phone_rule = 'required'));

ALTER TABLE events
    ADD COLUMN name_rule text NOT NULL DEFAULT 'required' CHECK (name_rule IN ('required','optional','hidden')),
    ADD COLUMN phone_rule text NOT NULL DEFAULT 'required' CHECK (phone_rule IN ('required','optional','hidden')),
    ADD COLUMN instructions varchar(400) NOT NULL DEFAULT '';

GRANT UPDATE(name_rule,phone_rule,instructions) ON site_forms,events TO facepass_app;
