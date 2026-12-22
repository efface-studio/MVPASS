SET LOCAL search_path TO fp, pg_catalog;

ALTER TABLE organizations
    ADD COLUMN admin_hours smallint NOT NULL DEFAULT 8 CHECK(admin_hours BETWEEN 1 AND 24),
    ADD COLUMN member_hours smallint NOT NULL DEFAULT 24 CHECK(member_hours BETWEEN 1 AND 720),
    ADD COLUMN qr_seconds smallint NOT NULL DEFAULT 60 CHECK(qr_seconds BETWEEN 30 AND 120),
    ADD COLUMN advance_days smallint NOT NULL DEFAULT 365 CHECK(advance_days BETWEEN 1 AND 365);
GRANT UPDATE(slug,admin_hours,member_hours,qr_seconds,advance_days) ON organizations TO facepass_control;

-- A retired hostname must not end up pointing users or old links at a new tenant.
CREATE TABLE control.addresses (
    slug text PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES fp.organizations
);
INSERT INTO control.addresses SELECT slug,id FROM fp.organizations;
CREATE FUNCTION control.reserve_address() RETURNS trigger LANGUAGE plpgsql
    SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    INSERT INTO control.addresses(slug,org_id) VALUES(NEW.slug,NEW.id)
    ON CONFLICT(slug) DO NOTHING;
    IF NOT EXISTS (SELECT FROM control.addresses WHERE slug=NEW.slug AND org_id=NEW.id) THEN
        RAISE EXCEPTION 'Address already reserved' USING ERRCODE='23505';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION control.reserve_address() FROM PUBLIC;
CREATE TRIGGER reserve_slug AFTER INSERT OR UPDATE OF slug ON fp.organizations
    FOR EACH ROW EXECUTE FUNCTION control.reserve_address();
GRANT SELECT ON control.addresses TO facepass_control;

-- Operations can revoke an institution's access without reading customer session
-- digests, password hashes, subject records, applications or biometric data.
GRANT SELECT(id,enabled,name,location) ON workplaces TO facepass_control;
GRANT SELECT(id,org_id,login,role,site_id,enabled),UPDATE(enabled) ON admins TO facepass_control;
GRANT SELECT(org_id,admin_id,expires_at,login_epoch),DELETE ON sessions TO facepass_control;
GRANT UPDATE(password_hash) ON control.operators TO facepass_control;
CREATE INDEX sessions_by_admin ON sessions(org_id,admin_id,expires_at);
CREATE INDEX control_changes_by_action ON control.changes(action,id DESC);
