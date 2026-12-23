SET LOCAL search_path TO fp, pg_catalog;

-- Live requests belong to the paired station, never to a visitor or member.
-- Reuse the device's organization and workplace row policies and lock order.
ALTER TABLE devices
    ADD COLUMN help_id uuid,
    ADD COLUMN help_at bigint,
    ADD COLUMN help_language text CHECK (help_language IN ('ko','zh','ja','en')),
    ADD COLUMN help_accepted boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT device_assistance_state CHECK (
        (help_id IS NULL AND help_at IS NULL AND help_language IS NULL AND NOT help_accepted)
        OR (help_id IS NOT NULL AND help_at IS NOT NULL AND help_language IS NOT NULL
            AND state = 'paired' AND purpose = 'attendance')
    );
