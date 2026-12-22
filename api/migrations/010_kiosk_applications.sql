SET LOCAL search_path TO fp, pg_catalog;

-- Turning on a front desk does not issue or activate an external link.
ALTER TABLE application_portals
    ADD COLUMN kiosk_enabled boolean NOT NULL DEFAULT false;
GRANT UPDATE(kiosk_enabled) ON application_portals TO facepass_app;

ALTER TABLE applications
    DROP CONSTRAINT applications_source_check,
    ADD CONSTRAINT applications_source_check CHECK (source IN ('public','admin','kiosk')),
    ADD COLUMN intake_device_id uuid,
    ADD FOREIGN KEY (org_id,site_id,intake_device_id) REFERENCES devices(org_id,site_id,id),
    ADD CHECK ((source='kiosk') = (intake_device_id IS NOT NULL));
