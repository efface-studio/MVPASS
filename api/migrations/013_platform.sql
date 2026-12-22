SET search_path TO fp, pg_catalog;

-- Retain the existing dedicated installations. New institutions must provide
-- their permitted features explicitly. No customer can edit these columns.
ALTER TABLE fp.organizations
    ADD COLUMN plan text NOT NULL DEFAULT 'institution' CHECK (plan IN ('basic','standard','institution')),
    ADD COLUMN enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN features text[] NOT NULL DEFAULT '{}',
    ADD COLUMN revision bigint NOT NULL DEFAULT 1,
    ADD COLUMN login_epoch bigint NOT NULL DEFAULT 0,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
UPDATE fp.organizations SET features=ARRAY['people','member','kiosk','multi','manual','qr','reservation',
    'face','offline','visitor','room','item','online','onsite','forms','xlsx','report_pdf','report_excel','audit'];
ALTER TABLE fp.organizations ALTER COLUMN features DROP DEFAULT;
ALTER TABLE fp.organizations ADD CHECK (cardinality(features)>0);
ALTER TABLE fp.sessions ADD COLUMN login_epoch bigint NOT NULL DEFAULT 0;

CREATE SCHEMA control;
REVOKE ALL ON SCHEMA control FROM PUBLIC;
GRANT USAGE ON SCHEMA control,fp TO facepass_control;
CREATE TABLE control.operators (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    login text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE control.sessions (
    digest bytea PRIMARY KEY,
    operator_id uuid NOT NULL REFERENCES control.operators,
    expires_at timestamptz NOT NULL
);
CREATE INDEX operator_sessions_expiry ON control.sessions(expires_at);
CREATE TABLE control.attempts (
    bucket bytea PRIMARY KEY,
    attempts integer NOT NULL,
    reset_at timestamptz NOT NULL
);
CREATE TABLE control.changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operator_id uuid NOT NULL REFERENCES control.operators,
    org_id uuid REFERENCES fp.organizations,
    action text NOT NULL,
    snapshot jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX control_changes_org ON control.changes(org_id,id DESC);
GRANT SELECT ON control.operators TO facepass_control;
GRANT SELECT,INSERT,DELETE ON control.sessions TO facepass_control;
GRANT SELECT,INSERT,UPDATE,DELETE ON control.attempts TO facepass_control;
GRANT SELECT,INSERT ON control.changes TO facepass_control;
CREATE POLICY manage_contracts ON fp.organizations TO facepass_control USING (true) WITH CHECK (true);
GRANT SELECT,UPDATE(name,plan,enabled,features,revision,login_epoch,updated_at) ON fp.organizations TO facepass_control;
-- Existing RLS also scopes the operator's workplace count to the selected org.
GRANT SELECT(org_id,deleted_at) ON fp.workplaces TO facepass_control;

-- This single operation never accepts the id of an existing organization.
-- The platform role cannot add an administrator to an existing customer or
-- read its password hashes, attendance records, applicants or face data.
CREATE FUNCTION control.provision(
    code text, title text, tier text, flags text[], first_site text,
    owner_login text, owner_hash text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ref uuid; manager uuid;
BEGIN
    INSERT INTO fp.organizations(slug,name,plan,features) VALUES(code,title,tier,flags) RETURNING id INTO ref;
    PERFORM set_config('fp.org',ref::text,true),set_config('fp.site','',true);
    INSERT INTO fp.workplaces(org_id,name) VALUES(ref,first_site);
    INSERT INTO fp.admins(org_id,login,password_hash,role) VALUES(ref,owner_login,owner_hash,'owner') RETURNING id INTO manager;
    INSERT INTO fp.audit_logs(org_id,actor_id,action,target_id) VALUES(ref,manager,'admin.created',manager);
    RETURN ref;
END $$;
REVOKE ALL ON FUNCTION control.provision(text,text,text,text[],text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.provision(text,text,text,text[],text,text,text) TO facepass_control;
