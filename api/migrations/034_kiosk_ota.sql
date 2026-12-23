SET LOCAL search_path TO fp, pg_catalog;

-- One monotonic clock makes an operator's reviewed snapshot valid for exactly one change.
CREATE TABLE control.ota_clock (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    revision bigint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991)
);
INSERT INTO control.ota_clock DEFAULT VALUES;
GRANT SELECT,UPDATE(revision) ON control.ota_clock TO facepass_control;

-- A release is a snapshot of EXACTLY the reviewed tenants, platforms and package digests.
-- Stopping the newest release never silently restores an older one.
CREATE TABLE kiosk_updates (
    org_id uuid NOT NULL REFERENCES organizations(id),
    platform text NOT NULL CHECK (platform IN ('android','ios','windows')),
    revision bigint NOT NULL CHECK (revision > 0),
    kind text NOT NULL CHECK (kind IN ('display','app')),
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    stopped_at timestamptz,
    PRIMARY KEY (org_id,platform,revision)
);
CREATE INDEX kiosk_updates_current ON kiosk_updates(org_id,platform,kind,revision DESC);
CREATE INDEX kiosk_updates_recent ON kiosk_updates(revision DESC);
ALTER TABLE kiosk_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE kiosk_updates FORCE ROW LEVEL SECURITY;
CREATE POLICY ota_management ON kiosk_updates TO facepass_control USING (true) WITH CHECK (true);
CREATE POLICY ota_read ON kiosk_updates FOR SELECT TO facepass_app USING (org_id=fp.tenant());
GRANT SELECT,INSERT,UPDATE(stopped_at) ON kiosk_updates TO facepass_control;
GRANT SELECT ON kiosk_updates TO facepass_app;

CREATE TABLE kiosk_receipts (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    version text NOT NULL CHECK (length(version) BETWEEN 1 AND 64),
    build integer NOT NULL CHECK (build > 0),
    display_revision bigint NOT NULL CHECK (display_revision>=0),
    app_revision bigint NOT NULL CHECK (app_revision>=0),
    status text NOT NULL CHECK (status IN ('idle','waiting','approval','downloading','installing','failed','installed','newer')),
    last_seen timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,device_id),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id) ON DELETE CASCADE
);
ALTER TABLE kiosk_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE kiosk_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY ota_telemetry ON kiosk_receipts FOR SELECT TO facepass_control USING (true);
CREATE POLICY ota_device ON kiosk_receipts TO facepass_app
    USING (org_id=fp.tenant() AND site_id=fp.site()) WITH CHECK (org_id=fp.tenant() AND site_id=fp.site());
GRANT SELECT, INSERT, UPDATE(version,build,display_revision,app_revision,status,last_seen)
    ON kiosk_receipts TO facepass_app;
GRANT SELECT ON kiosk_receipts TO facepass_control;
-- No access to credentials, private records or member data. Existing device RLS still applies.
GRANT SELECT(org_id,id,name,platform,state,last_seen,app_version) ON devices TO facepass_control;
