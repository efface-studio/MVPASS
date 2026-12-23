SET LOCAL search_path TO fp, pg_catalog;

-- Local hold is independent of the site-wide portal and must never enable a service.
ALTER TABLE devices ADD COLUMN intake_paused boolean NOT NULL DEFAULT false;
CREATE INDEX station_intake_today ON applications(org_id,site_id,intake_device_id,submitted_at)
    WHERE intake_device_id IS NOT NULL;
