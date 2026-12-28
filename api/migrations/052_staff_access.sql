SET LOCAL search_path TO fp, pg_catalog;

-- The public handle is random and unrelated to the bearer credential.
ALTER TABLE sessions ADD COLUMN handle uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN client text, ADD COLUMN started timestamptz;
ALTER TABLE control.sessions ADD COLUMN handle uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN client text, ADD COLUMN started timestamptz;
ALTER TABLE member_sessions ADD COLUMN handle uuid NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN client text;
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz;
ALTER TABLE control.sessions ADD COLUMN last_seen_at timestamptz;
ALTER TABLE member_sessions ADD COLUMN last_seen_at timestamptz;
GRANT UPDATE(last_seen_at) ON control.sessions TO facepass_control;
GRANT UPDATE(last_seen_at) ON member_sessions TO facepass_app;
CREATE UNIQUE INDEX browser_handle ON sessions(org_id,handle);
CREATE UNIQUE INDEX operator_handle ON control.sessions(handle);
CREATE UNIQUE INDEX member_handle ON member_sessions(org_id,handle);

CREATE TABLE control.staff_codes (
    org_id uuid NOT NULL REFERENCES fp.organizations, id uuid NOT NULL DEFAULT gen_random_uuid(),
    login text NOT NULL, admin_id uuid, issuer uuid NOT NULL REFERENCES control.operators,
    digest bytea NOT NULL CHECK(octet_length(digest)=32),
    role text NOT NULL CHECK (role IN ('owner','manager','auditor')),
    site_id uuid, expires_at timestamptz NOT NULL,
    PRIMARY KEY(org_id,login), UNIQUE(org_id,id),
    FOREIGN KEY(org_id,admin_id) REFERENCES fp.admins ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id) REFERENCES fp.workplaces,
    CHECK ((role='owner')=(site_id IS NULL))
);
ALTER TABLE control.staff_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY institution ON control.staff_codes TO facepass_control
    USING(org_id=fp.tenant()) WITH CHECK(org_id=fp.tenant());
GRANT INSERT,DELETE ON control.staff_codes TO facepass_control;
GRANT SELECT(id,org_id,login,admin_id,role,site_id,expires_at) ON control.staff_codes TO facepass_control;
GRANT UPDATE(role,site_id) ON fp.admins TO facepass_control;

-- Issued only from the server maintenance console. The web service cannot issue a code.
CREATE TABLE control.operator_codes (
    operator_id uuid PRIMARY KEY REFERENCES control.operators ON DELETE CASCADE,
    digest bytea NOT NULL CHECK(octet_length(digest)=32), expires_at timestamptz NOT NULL
);
GRANT SELECT,DELETE ON control.operator_codes TO facepass_control;
CREATE FUNCTION control.staff_credentials_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    IF TG_TABLE_NAME='organizations' THEN
        DELETE FROM control.staff_codes WHERE org_id=NEW.id;
    ELSIF TG_TABLE_NAME='operators' THEN
        DELETE FROM control.operator_codes WHERE operator_id=NEW.id;
        DELETE FROM control.staff_codes WHERE issuer=NEW.id;
    ELSE
        DELETE FROM fp.sessions WHERE org_id=NEW.org_id AND admin_id=NEW.id;
        DELETE FROM control.staff_codes WHERE org_id=NEW.org_id AND admin_id=NEW.id;
        IF (OLD.role,OLD.site_id,OLD.enabled) IS DISTINCT FROM (NEW.role,NEW.site_id,NEW.enabled) THEN
            UPDATE fp.install_links SET revoked=extract(epoch FROM now())::bigint
                WHERE org_id=NEW.org_id AND issuer=NEW.id AND revoked IS NULL;
            DELETE FROM fp.operator_keys WHERE org_id=NEW.org_id AND admin_id=NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION control.staff_credentials_changed() FROM PUBLIC;
CREATE TRIGGER invalidate_staff AFTER UPDATE OF role,site_id,password_hash,enabled ON admins
    FOR EACH ROW WHEN ((OLD.role,OLD.site_id,OLD.password_hash,OLD.enabled)
      IS DISTINCT FROM (NEW.role,NEW.site_id,NEW.password_hash,NEW.enabled))
    EXECUTE FUNCTION control.staff_credentials_changed();
CREATE TRIGGER invalidate_codes AFTER UPDATE OF login_epoch,enabled ON organizations
    FOR EACH ROW WHEN (OLD.login_epoch<>NEW.login_epoch OR OLD.enabled<>NEW.enabled)
    EXECUTE FUNCTION control.staff_credentials_changed();
CREATE TRIGGER invalidate_codes AFTER UPDATE OF password_hash,enabled ON control.operators
    FOR EACH ROW WHEN (OLD.password_hash<>NEW.password_hash OR OLD.enabled<>NEW.enabled)
    EXECUTE FUNCTION control.staff_credentials_changed();

-- Re-read after verifying the hash and serialize issuance with resets
-- without granting the application role UPDATE on administrator records.
CREATE FUNCTION fp.confirm_admin_login(person uuid, proof text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    SELECT true FROM fp.admins WHERE org_id=fp.tenant() AND id=person
      AND enabled AND password_hash=proof FOR SHARE
$$;
REVOKE ALL ON FUNCTION fp.confirm_admin_login(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fp.confirm_admin_login(uuid,text) TO facepass_app;

-- Only a live authenticated session and the previously verified hash may change
-- the caller's password. Do not give the web role a general UPDATE on admins.
CREATE FUNCTION fp.replace_admin_secret(proof bytea, old_hash text, new_hash text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    UPDATE fp.admins a SET password_hash=new_hash
    FROM fp.sessions s JOIN fp.organizations o ON s.org_id=o.id
    WHERE a.org_id=fp.tenant() AND a.org_id=s.org_id AND a.id=s.admin_id
      AND a.enabled AND o.enabled AND s.login_epoch=o.login_epoch AND s.expires_at>now()
      AND s.digest=proof AND a.password_hash=old_hash
      AND (fp.site() IS NULL OR fp.site()=a.site_id)
    RETURNING a.id
$$;
REVOKE ALL ON FUNCTION fp.replace_admin_secret(bytea,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fp.replace_admin_secret(bytea,text,text) TO facepass_app;

-- Never grant the application role access to staff codes or arbitrary staff creation.
CREATE FUNCTION fp.accept_staff_code(account text, proof bytea, secret_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE pass control.staff_codes; person uuid;
BEGIN
    DELETE FROM control.staff_codes c
    WHERE c.org_id=fp.tenant() AND fp.site() IS NULL AND c.login=account AND c.digest=proof
        AND c.expires_at>clock_timestamp()
        AND EXISTS (SELECT FROM fp.organizations WHERE id=c.org_id AND enabled)
        AND EXISTS (SELECT FROM control.operators WHERE id=c.issuer AND enabled)
        AND (c.site_id IS NULL OR EXISTS (SELECT FROM fp.workplaces w WHERE
             (w.org_id,w.id)=(c.org_id,c.site_id) AND w.deleted_at IS NULL AND w.enabled))
    RETURNING * INTO pass;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF pass.admin_id IS NULL THEN
        INSERT INTO fp.admins(org_id,login,password_hash,role,site_id)
            VALUES(pass.org_id,pass.login,secret_hash,pass.role,pass.site_id)
            ON CONFLICT DO NOTHING RETURNING id INTO person;
    ELSE
        UPDATE fp.admins SET password_hash=secret_hash WHERE org_id=pass.org_id
            AND id=pass.admin_id AND enabled AND login=pass.login
            AND role=pass.role AND site_id IS NOT DISTINCT FROM pass.site_id
        RETURNING id INTO person;
    END IF;
    IF person IS NOT NULL THEN
        INSERT INTO control.changes(operator_id,org_id,action)
          VALUES(pass.issuer,pass.org_id,CASE WHEN pass.admin_id IS NULL THEN 'admin.joined' ELSE 'admin.recovered' END);
        INSERT INTO fp.audit_logs(org_id,site_id,actor_id,action,target_id)
          VALUES(pass.org_id,pass.site_id,person,CASE WHEN pass.admin_id IS NULL THEN 'admin.joined' ELSE 'admin.recovered' END,person);
    END IF;
    RETURN person;
END $$;
REVOKE ALL ON FUNCTION fp.accept_staff_code(text,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fp.accept_staff_code(text,bytea,text) TO facepass_app;
