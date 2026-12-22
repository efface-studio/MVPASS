SET LOCAL search_path TO fp, pg_catalog;

-- Signup requires an explicit choice by the institution, independently of a public application link.
ALTER TABLE workplaces ADD COLUMN signup_open boolean NOT NULL DEFAULT false,
    ADD COLUMN member_intake boolean NOT NULL DEFAULT true;

CREATE TABLE web_members (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL,
    login text NOT NULL CHECK (login=lower(login)), password_hash text NOT NULL,
    user_id uuid, request_box bytea, requested_at bigint NOT NULL,
    PRIMARY KEY (org_id,site_id,id),
    UNIQUE (org_id,login), UNIQUE(org_id,user_id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    CHECK ((user_id IS NULL) = (request_box IS NOT NULL))
);
CREATE INDEX membership_review ON web_members(org_id,site_id,requested_at) WHERE user_id IS NULL;

CREATE TABLE member_sessions (
    org_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL,
    digest bytea NOT NULL CHECK (octet_length(digest)=32),
    issued_at bigint NOT NULL, expires_at bigint NOT NULL, login_epoch bigint NOT NULL,
    PRIMARY KEY (org_id,digest), UNIQUE(org_id,site_id,account_id,digest),
    FOREIGN KEY(org_id,site_id,account_id) REFERENCES web_members ON DELETE CASCADE
);
CREATE INDEX expired_member_session ON member_sessions(org_id,expires_at);

-- The sole current pass per account is also bound to the particular browser session.
CREATE TABLE member_codes (
    org_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL,
    session_digest bytea NOT NULL, digest bytea NOT NULL CHECK (octet_length(digest)=32),
    issued_at bigint NOT NULL, expires_at bigint NOT NULL,
    used_at bigint, device_id uuid, result text,
    PRIMARY KEY (org_id,site_id,account_id), UNIQUE(org_id,site_id,digest),
    FOREIGN KEY(org_id,site_id,account_id,session_digest) REFERENCES member_sessions(org_id,site_id,account_id,digest) ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id),
    CHECK ((used_at IS NULL)=(result IS NULL) AND (used_at IS NULL)=(device_id IS NULL))
);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['web_members','member_sessions','member_codes'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE(user_id,request_box),DELETE ON web_members TO facepass_app;
GRANT SELECT,INSERT,DELETE ON member_sessions TO facepass_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON member_codes TO facepass_app;

-- Disabling a member or changing the validity period invalidates open passes, even after a re-enable.
CREATE FUNCTION invalidate_web_sessions() RETURNS trigger LANGUAGE plpgsql
    SET search_path TO fp, pg_catalog AS $$
BEGIN
    IF TG_TABLE_NAME='workplaces' THEN
        DELETE FROM member_sessions WHERE org_id=NEW.org_id AND site_id=NEW.id;
        IF NEW.deleted_at IS NOT NULL THEN
            DELETE FROM web_members WHERE org_id=NEW.org_id AND site_id=NEW.id AND user_id IS NULL;
        END IF;
    ELSIF TG_TABLE_NAME='users' THEN
        DELETE FROM member_sessions s USING web_members m WHERE (m.org_id,m.user_id)=(NEW.org_id,NEW.id)
            AND (s.org_id,s.site_id,s.account_id)=(m.org_id,m.site_id,m.id);
    ELSE
        DELETE FROM member_sessions s USING web_members m WHERE (m.org_id,m.site_id,m.user_id)=(NEW.org_id,NEW.site_id,NEW.user_id)
            AND (s.org_id,s.site_id,s.account_id)=(m.org_id,m.site_id,m.id);
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION invalidate_web_sessions() FROM PUBLIC;
CREATE TRIGGER member_disable AFTER UPDATE OF enabled ON users FOR EACH ROW
    WHEN (NOT NEW.enabled) EXECUTE FUNCTION invalidate_web_sessions();
CREATE TRIGGER member_site_change AFTER UPDATE OF enabled,deleted_at ON workplaces FOR EACH ROW
    WHEN (NOT NEW.enabled OR NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION invalidate_web_sessions();
CREATE TRIGGER member_permission_change AFTER UPDATE OF enabled,starts,ends ON access_permissions FOR EACH ROW
    WHEN (NOT NEW.enabled OR NEW.starts<>OLD.starts OR NEW.ends<>OLD.ends) EXECUTE FUNCTION invalidate_web_sessions();

ALTER TABLE applications
    DROP CONSTRAINT applications_source_check,
    ADD CONSTRAINT applications_source_check CHECK (source IN ('public','admin','kiosk','member')),
    ADD COLUMN member_user uuid,
    ADD FOREIGN KEY (org_id,site_id,member_user) REFERENCES access_permissions ON DELETE SET NULL (member_user);
CREATE INDEX member_history ON applications(org_id,site_id,member_user,submitted_at DESC) WHERE member_user IS NOT NULL;

ALTER TABLE visits DROP CONSTRAINT visit_source;
ALTER TABLE visits ADD CONSTRAINT visit_source CHECK (
  (method='operator' AND admin_id IS NOT NULL AND device_id IS NULL AND event_id IS NULL AND mode='online')
  OR (method='face' AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL)
  OR (method IN ('local_face','local_operator') AND admin_id IS NULL AND device_id IS NOT NULL
      AND event_id IS NOT NULL AND purpose='attendance')
  OR (method='qr' AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL
      AND purpose='attendance' AND mode='online')
);
DROP TRIGGER local_admin_visits ON visits;
CREATE TRIGGER local_admin_visits AFTER INSERT ON visits
    FOR EACH ROW WHEN (NEW.purpose='attendance' AND NEW.method IN ('operator','face','qr'))
    EXECUTE FUNCTION flag_local_directory();
