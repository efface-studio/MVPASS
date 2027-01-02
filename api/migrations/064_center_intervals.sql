-- A center preset and general room settings can alternate. Keep the two
-- revisions independent, even when the same room already has a stored rule.
ALTER TABLE fp.booking_rules
    ADD COLUMN center_minutes smallint CHECK (center_minutes IN (15,30,60)),
    ADD COLUMN center_revision integer NOT NULL DEFAULT 0 CHECK (center_revision >= 0);
GRANT UPDATE(center_minutes,center_revision) ON fp.booking_rules TO facepass_app;
