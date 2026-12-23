SET LOCAL search_path TO fp,pg_catalog;

-- One short-lived, device-bound roster at a time. Neither a name nor a date
-- of birth or a typed number is written into an action or persisted here.
CREATE TABLE center_drafts (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL,
    ref uuid NOT NULL, expires_at bigint NOT NULL, resource_id uuid NOT NULL,
    booking_id uuid, until_at bigint NOT NULL, subjects uuid[] NOT NULL,
    version int NOT NULL DEFAULT 1,
    PRIMARY KEY(org_id,site_id,device_id),
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id) ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,resource_id) REFERENCES resources,
    FOREIGN KEY(org_id,site_id,booking_id) REFERENCES applications,
    CHECK(cardinality(subjects)>0)
);
ALTER TABLE center_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE center_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON center_drafts USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON center_drafts AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE,DELETE ON center_drafts TO facepass_app;
