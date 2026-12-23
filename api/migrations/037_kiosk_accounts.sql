SET LOCAL search_path TO fp, pg_catalog;

-- A device ID is permanent evidence of which installation produced a record.
-- Replacement retires the login on the old row and binds it to a new ID.
CREATE TABLE kiosk_accounts (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    login text NOT NULL CHECK (login ~ '^[a-z0-9][a-z0-9_-]{1,31}$'),
    password_hash text,
    PRIMARY KEY (org_id, device_id),
    FOREIGN KEY (org_id, site_id, device_id) REFERENCES devices(org_id, site_id, id)
);
CREATE UNIQUE INDEX kiosk_active_login ON kiosk_accounts(org_id, login)
    WHERE password_hash IS NOT NULL;

ALTER TABLE kiosk_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE kiosk_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON kiosk_accounts USING (org_id=fp.tenant())
    WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON kiosk_accounts AS RESTRICTIVE
    USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT, INSERT, UPDATE (password_hash) ON kiosk_accounts TO facepass_app;
