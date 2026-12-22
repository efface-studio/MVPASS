SET LOCAL search_path TO fp, pg_catalog;
UPDATE organizations SET features=array_append(features,'kiosk_login'),
    revision=revision+1,updated_at=now()
    WHERE 'kiosk'=ANY(features) AND 'member'=ANY(features)
      AND NOT 'kiosk_login'=ANY(features);

-- One temporary service identity per terminal. No password, QR or raw grant is retained.
CREATE TABLE terminal_members (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL,
    account_id uuid NOT NULL, digest bytea NOT NULL CHECK(octet_length(digest)=32),
    method text NOT NULL CHECK(method IN ('qr','kiosk_login')),
    expires_at bigint NOT NULL, contract_revision bigint NOT NULL,
    PRIMARY KEY (org_id,site_id,device_id),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id) ON DELETE CASCADE,
    FOREIGN KEY (org_id,site_id,account_id) REFERENCES web_members ON DELETE CASCADE
);
ALTER TABLE terminal_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE terminal_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON terminal_members USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON terminal_members AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,DELETE ON terminal_members TO facepass_app;

CREATE FUNCTION end_terminal_sessions() RETURNS trigger LANGUAGE plpgsql SET search_path TO fp,pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME='devices' THEN
        DELETE FROM terminal_members WHERE org_id=NEW.org_id AND site_id=NEW.site_id AND device_id=NEW.id;
    ELSIF TG_TABLE_NAME='users' THEN
        DELETE FROM terminal_members t USING web_members m WHERE (m.org_id,m.user_id)=(NEW.org_id,NEW.id)
            AND (t.org_id,t.site_id,t.account_id)=(m.org_id,m.site_id,m.id);
    ELSIF TG_TABLE_NAME='workplaces' THEN
        DELETE FROM terminal_members WHERE org_id=NEW.org_id AND site_id=NEW.id;
    ELSIF TG_TABLE_NAME='application_portals' THEN
        DELETE FROM terminal_members WHERE org_id=NEW.org_id AND site_id=NEW.site_id;
    ELSE
        DELETE FROM terminal_members t USING web_members m WHERE (m.org_id,m.site_id,m.user_id)=(NEW.org_id,NEW.site_id,NEW.user_id)
            AND (t.org_id,t.site_id,t.account_id)=(m.org_id,m.site_id,m.id);
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION end_terminal_sessions() FROM PUBLIC;
CREATE TRIGGER kiosk_device_off AFTER UPDATE OF state ON devices FOR EACH ROW
    WHEN (NEW.state<>'paired') EXECUTE FUNCTION end_terminal_sessions();
CREATE TRIGGER kiosk_user_off AFTER UPDATE OF enabled ON users FOR EACH ROW
    WHEN (NOT NEW.enabled) EXECUTE FUNCTION end_terminal_sessions();
CREATE TRIGGER kiosk_site_off AFTER UPDATE OF enabled,deleted_at ON workplaces FOR EACH ROW
    WHEN (NOT NEW.enabled OR NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION end_terminal_sessions();
CREATE TRIGGER kiosk_intake_off AFTER UPDATE OF kiosk_enabled ON application_portals FOR EACH ROW
    WHEN (NOT NEW.kiosk_enabled) EXECUTE FUNCTION end_terminal_sessions();
CREATE TRIGGER kiosk_user_change AFTER UPDATE OF enabled,starts,ends ON access_permissions FOR EACH ROW
    WHEN (NOT NEW.enabled OR NEW.starts<>OLD.starts OR NEW.ends<>OLD.ends) EXECUTE FUNCTION end_terminal_sessions();

ALTER TABLE visits DROP CONSTRAINT visit_source;
ALTER TABLE visits ADD CONSTRAINT visit_source CHECK (
  (method='operator' AND admin_id IS NOT NULL AND device_id IS NULL AND event_id IS NULL AND mode='online')
  OR (method='face' AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL)
  OR (method IN ('local_face','local_operator') AND admin_id IS NULL AND device_id IS NOT NULL
      AND event_id IS NOT NULL AND purpose='attendance')
  OR (method IN ('qr','kiosk_login') AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL
      AND purpose='attendance' AND mode='online')
);
DROP TRIGGER local_admin_visits ON visits;
CREATE TRIGGER local_admin_visits AFTER INSERT ON visits
    FOR EACH ROW WHEN (NEW.purpose='attendance' AND NEW.method IN ('operator','face','qr','kiosk_login'))
    EXECUTE FUNCTION flag_local_directory();
