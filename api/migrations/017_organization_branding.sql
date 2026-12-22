SET LOCAL search_path TO fp, pg_catalog;

CREATE TABLE organization_branding (
    org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
    accent text CHECK (accent ~ '^#[0-9A-F]{6}$'),
    logo bytea CHECK (octet_length(logo) BETWEEN 1 AND 49152),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);
ALTER TABLE organization_branding ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON organization_branding
    USING (org_id = fp.tenant()) WITH CHECK (org_id = fp.tenant());
GRANT SELECT,INSERT,UPDATE(accent,logo,revision) ON organization_branding TO facepass_app;
