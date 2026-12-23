SET LOCAL search_path TO fp, pg_catalog;

-- The one-time value is shown to the issuing owner once. Only its MAC is retained.
CREATE TABLE member_recovery (
    org_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('login','password')),
    digest bytea NOT NULL CHECK (octet_length(digest)=32),
    expires_at bigint NOT NULL, login_epoch bigint NOT NULL,
    PRIMARY KEY (org_id,site_id,account_id,purpose), UNIQUE(org_id,digest),
    FOREIGN KEY (org_id,site_id,account_id) REFERENCES web_members ON DELETE CASCADE
);
CREATE INDEX expired_member_recovery ON member_recovery(org_id,expires_at);
ALTER TABLE member_recovery ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_recovery FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON member_recovery USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON member_recovery AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,DELETE ON member_recovery TO facepass_app;
GRANT UPDATE(password_hash) ON web_members TO facepass_app;

-- A credential change also invalidates active QR passes via the session FK.
CREATE FUNCTION end_member_recovery() RETURNS trigger LANGUAGE plpgsql
    SET search_path TO fp, pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME='web_members' THEN
        DELETE FROM member_sessions WHERE (org_id,site_id,account_id)=(NEW.org_id,NEW.site_id,NEW.id);
        DELETE FROM terminal_members WHERE (org_id,site_id,account_id)=(NEW.org_id,NEW.site_id,NEW.id);
        DELETE FROM member_recovery WHERE (org_id,site_id,account_id)=(NEW.org_id,NEW.site_id,NEW.id);
    ELSIF TG_TABLE_NAME='workplaces' THEN
        DELETE FROM member_recovery WHERE org_id=NEW.org_id AND site_id=NEW.id;
    ELSIF TG_TABLE_NAME='users' THEN
        DELETE FROM member_recovery r USING web_members m WHERE (m.org_id,m.user_id)=(NEW.org_id,NEW.id)
           AND (r.org_id,r.site_id,r.account_id)=(m.org_id,m.site_id,m.id);
    ELSE
        DELETE FROM member_recovery r USING web_members m
           WHERE (m.org_id,m.site_id,m.user_id)=(NEW.org_id,NEW.site_id,NEW.user_id)
           AND (r.org_id,r.site_id,r.account_id)=(m.org_id,m.site_id,m.id);
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION end_member_recovery() FROM PUBLIC;
CREATE TRIGGER member_password_changed AFTER UPDATE OF password_hash ON web_members
    FOR EACH ROW WHEN (NEW.password_hash<>OLD.password_hash) EXECUTE FUNCTION end_member_recovery();
CREATE TRIGGER recovery_user_off AFTER UPDATE OF enabled ON users
    FOR EACH ROW WHEN (NOT NEW.enabled) EXECUTE FUNCTION end_member_recovery();
CREATE TRIGGER recovery_site_off AFTER UPDATE OF enabled,deleted_at ON workplaces
    FOR EACH ROW WHEN (NOT NEW.enabled OR NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION end_member_recovery();
CREATE TRIGGER recovery_permission_change AFTER UPDATE OF enabled,starts,ends ON access_permissions
    FOR EACH ROW WHEN (NOT NEW.enabled OR NEW.starts<>OLD.starts OR NEW.ends<>OLD.ends)
    EXECUTE FUNCTION end_member_recovery();
