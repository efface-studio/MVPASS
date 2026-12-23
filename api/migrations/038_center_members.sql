SET LOCAL search_path TO fp,pg_catalog;

-- Keep issued prefixes unavailable even after an account has been erased.
-- This table cannot link a retired number to a person or branch.
CREATE TABLE center_issued (
    org_id uuid NOT NULL REFERENCES organizations,
    prefix text NOT NULL CHECK (prefix ~ '^[0-9]{5}$'),
    PRIMARY KEY (org_id,prefix)
);
ALTER TABLE center_issued ENABLE ROW LEVEL SECURITY;
ALTER TABLE center_issued FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON center_issued USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
GRANT SELECT,INSERT ON center_issued TO facepass_app;

-- Consent, date of birth, gender, residency and guardian evidence are encrypted
-- together. Exact name + birthday lookup has a branch-specific keyed index.
CREATE TABLE center_profiles (
    org_id uuid NOT NULL, site_id uuid NOT NULL, user_id uuid NOT NULL, account_id uuid NOT NULL,
    number text NOT NULL CHECK (number ~ '^[0-9]{8}$'),
    lookup bytea NOT NULL CHECK (octet_length(lookup)=32),
    detail_box bytea NOT NULL, joined_at bigint NOT NULL,
    subject uuid NOT NULL DEFAULT gen_random_uuid(),
    PRIMARY KEY(org_id,site_id,user_id),
    UNIQUE(org_id,number), UNIQUE(org_id,subject), UNIQUE(org_id,account_id),
    FOREIGN KEY(org_id,site_id,account_id) REFERENCES web_members ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE
);
CREATE INDEX center_name_birth ON center_profiles(org_id,site_id,lookup);
ALTER TABLE center_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE center_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON center_profiles USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON center_profiles AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE(lookup) ON center_profiles TO facepass_app;
