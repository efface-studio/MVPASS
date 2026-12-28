SET LOCAL search_path TO fp, pg_catalog;

-- Staff explicitly opt in to publishing contact details on their branch.
ALTER TABLE workplaces ADD COLUMN help_phone text NOT NULL DEFAULT '',
    ADD COLUMN help_desk text NOT NULL DEFAULT '';

-- A declined application must remain deleted. Only an unguessable proof can see
-- that its receipt has closed, until the original review deadline.
CREATE TABLE signup_receipts (
    org_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid,
    digest bytea NOT NULL CHECK(octet_length(digest)=32),
    expires_at bigint NOT NULL,
    follow_up text CHECK(follow_up IN ('identity','consent','information','visit')),
    PRIMARY KEY(org_id,digest), UNIQUE(org_id,site_id,account_id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY (org_id,site_id,account_id) REFERENCES web_members ON DELETE SET NULL (account_id)
);
ALTER TABLE signup_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE signup_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON signup_receipts USING(org_id=fp.tenant()) WITH CHECK(org_id=fp.tenant());
CREATE POLICY site_only ON signup_receipts AS RESTRICTIVE USING(fp.site() IS NULL OR site_id=fp.site());
CREATE INDEX receipt_expiry ON signup_receipts(org_id,expires_at);
GRANT SELECT,INSERT,DELETE,UPDATE(follow_up) ON signup_receipts TO facepass_app;
CREATE INDEX self_visits ON visits(org_id,site_id,user_id,moment DESC,id);
