SET LOCAL search_path TO fp, pg_catalog;

-- Pause new public requests without changing the link or the receipt key.
ALTER TABLE application_portals ADD COLUMN accepting boolean NOT NULL DEFAULT true;
GRANT UPDATE(accepting) ON application_portals TO facepass_app;

-- One transition per application. There is no copied contact detail or message body.
ALTER TABLE applications
    ADD COLUMN promoted_at bigint,
    ADD COLUMN promotion_seen_at bigint,
    ADD COLUMN promotion_checked_at bigint,
    ADD COLUMN decline_reason text,
    ADD CHECK (promoted_at IS NULL OR (event_id IS NOT NULL AND queued_at IS NOT NULL)),
    ADD CHECK (promotion_seen_at IS NULL OR promoted_at IS NOT NULL),
    ADD CHECK (promotion_checked_at IS NULL OR promoted_at IS NOT NULL),
    ADD CHECK (decline_reason IS NULL OR (state='declined' AND
               decline_reason IN ('schedule','capacity','eligibility','incomplete','policy','contact')));
GRANT UPDATE(promoted_at,promotion_seen_at,promotion_checked_at,decline_reason)
    ON applications TO facepass_app;
CREATE INDEX unresolved_event_promotions ON applications(org_id,site_id,member_user,promoted_at)
    WHERE promoted_at IS NOT NULL AND state='approved' AND promotion_seen_at IS NULL;
