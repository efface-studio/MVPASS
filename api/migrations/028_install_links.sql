SET LOCAL search_path TO fp, pg_catalog;

-- Only the invitation ID is stored. Every capability is derived for a specific purpose and tenant.
CREATE TABLE install_links (
    org_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    site_id uuid, issuer uuid NOT NULL, login_epoch bigint NOT NULL,
    platform text NOT NULL CHECK (platform IN ('android','ios','windows')),
    digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
    created bigint NOT NULL, expires bigint NOT NULL, revoked bigint,
    last_download bigint, downloads integer NOT NULL DEFAULT 0 CHECK (downloads >= 0),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY (org_id,issuer) REFERENCES admins ON DELETE CASCADE,
    CHECK (expires > created AND expires - created <= 86400)
);
CREATE INDEX install_recent ON install_links(org_id,expires DESC);
ALTER TABLE install_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE install_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON install_links USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON install_links AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE(revoked,last_download,downloads),DELETE ON install_links TO facepass_app;
