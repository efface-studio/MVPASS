-- Run once in a dedicated database as its migration owner.
CREATE SCHEMA fp;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA fp FROM PUBLIC;
GRANT USAGE ON SCHEMA fp TO facepass_app;
SET search_path TO fp, pg_catalog;

CREATE TABLE organizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE model_versions (
    org_id uuid NOT NULL REFERENCES organizations,
    version text NOT NULL,
    profile jsonb NOT NULL,
    approved_until bigint NOT NULL,
    approval_hash bytea NOT NULL,
    disabled boolean NOT NULL DEFAULT false,
    PRIMARY KEY (org_id,version)
);
CREATE TABLE workplaces (
    org_id uuid NOT NULL REFERENCES organizations,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    location text NOT NULL DEFAULT '',
    enabled boolean NOT NULL DEFAULT true,
    offline_seconds integer NOT NULL DEFAULT 0 CHECK (offline_seconds BETWEEN 0 AND 86400),
    model_version text,
    revision bigint NOT NULL DEFAULT 1,
    deleted_at timestamptz,
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,model_version) REFERENCES model_versions
);
CREATE UNIQUE INDEX workplaces_current ON workplaces(org_id,name) WHERE deleted_at IS NULL;

CREATE TABLE admins (
    org_id uuid NOT NULL REFERENCES organizations,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    login text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('owner','manager','auditor')),
    site_id uuid,
    enabled boolean NOT NULL DEFAULT true,
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,login),
    CHECK ((role = 'owner') = (site_id IS NULL)),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE TABLE sessions (
    org_id uuid NOT NULL,
    digest bytea NOT NULL,
    admin_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (org_id,digest),
    FOREIGN KEY (org_id,admin_id) REFERENCES admins ON DELETE CASCADE
);
CREATE TABLE login_limits (
    org_id uuid NOT NULL REFERENCES organizations,
    bucket bytea NOT NULL,
    attempts integer NOT NULL,
    reset_at timestamptz NOT NULL,
    PRIMARY KEY (org_id,bucket)
);
CREATE TABLE users (
    org_id uuid NOT NULL REFERENCES organizations,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    employee_no text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id, employee_no)
);
CREATE TABLE access_permissions (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    starts bigint NOT NULL,
    ends bigint NOT NULL,
    basis text CHECK (basis IN ('consent','law')),
    basis_ref text,
    basis_at timestamptz,
    CHECK (ends > starts),
    CHECK ((basis IS NULL AND basis_ref IS NULL AND basis_at IS NULL) OR
           (basis IS NOT NULL AND basis_ref IS NOT NULL AND basis_at IS NOT NULL)),
    PRIMARY KEY (org_id,site_id,user_id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY (org_id,user_id) REFERENCES users ON DELETE CASCADE
);
CREATE INDEX permissions_person ON access_permissions(org_id,user_id);

CREATE TABLE devices (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    platform text NOT NULL CHECK (platform IN ('android','ipados')),
    state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','paired','blocked','wipe','wiped')),
    app_version text,
    model_version text,
    health text CHECK (health IN ('ok','thermal','memory','camera')),
    memory_mb integer,
    last_seen timestamptz,
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,site_id,id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE INDEX devices_site ON devices(org_id,site_id,last_seen DESC);
CREATE TABLE device_credentials (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    pairing_hash bytea,
    pairing_until timestamptz,
    public_key bytea,
    trusted_until bigint,
    approved_app text,
    approved_model text,
    approval_hash bytea,
    PRIMARY KEY (org_id,device_id),
    UNIQUE (org_id,public_key),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id)
);
CREATE TABLE request_nonces (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    nonce uuid NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,device_id,nonce),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id)
);
CREATE INDEX request_nonces_expiry ON request_nonces(org_id,device_id,received_at);
CREATE TABLE enrollment_tickets (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    user_id uuid NOT NULL,
    ticket_hash bytea NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (org_id,site_id,user_id),
    UNIQUE (org_id,ticket_hash),
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id)
);
CREATE TABLE face_templates (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid NOT NULL,
    version text NOT NULL,
    key_id text NOT NULL,
    nonce bytea NOT NULL CHECK (octet_length(nonce)=12),
    ciphertext bytea NOT NULL CHECK (octet_length(ciphertext)=1552),
    enrolled_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,site_id,user_id),
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    FOREIGN KEY (org_id,version) REFERENCES model_versions
);
CREATE TABLE device_sync_logs (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    id uuid NOT NULL,
    issued_at bigint NOT NULL,
    lease_until bigint NOT NULL,
    offline_until bigint NOT NULL,
    revision bigint NOT NULL,
    version text,
    action text NOT NULL,
    PRIMARY KEY (org_id,device_id,id),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id)
);
CREATE INDEX sync_by_device ON device_sync_logs(org_id,site_id,device_id,issued_at DESC);
CREATE TABLE access_logs (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    id uuid NOT NULL,
    user_id uuid,
    occurred_at bigint NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    mode text NOT NULL CHECK (mode IN ('online','offline')),
    result text NOT NULL CHECK (result IN ('approved','denied','reported','unconfirmed')),
    reason text NOT NULL,
    version text NOT NULL,
    revision bigint NOT NULL,
    lease_id uuid NOT NULL,
    event_hash bytea NOT NULL,
    seal bytea NOT NULL,
    PRIMARY KEY (org_id,device_id,id),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id)
);
CREATE INDEX logs_recent ON access_logs(org_id,occurred_at DESC,id DESC);
CREATE INDEX logs_site ON access_logs(org_id,site_id,occurred_at DESC,id DESC);
CREATE INDEX logs_person ON access_logs(org_id,user_id,occurred_at DESC);
CREATE TABLE audit_logs (
    org_id uuid NOT NULL REFERENCES organizations,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    site_id uuid,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    target_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE INDEX audit_recent ON audit_logs(org_id,created_at DESC);

-- Scope is always transaction-local. The web/terminal runtime cannot own these tables.
CREATE FUNCTION tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('fp.org',true),'')::uuid $$;
CREATE FUNCTION site() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('fp.site',true),'')::uuid $$;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['admins','model_versions','sessions','login_limits','users','workplaces',
        'access_permissions','devices','device_credentials','request_nonces','enrollment_tickets',
        'face_templates','device_sync_logs','access_logs','audit_logs'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['access_permissions','devices','device_credentials','request_nonces','enrollment_tickets',
        'face_templates','device_sync_logs','access_logs','audit_logs'] LOOP
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
CREATE POLICY site_only ON workplaces AS RESTRICTIVE USING (fp.site() IS NULL OR id=fp.site());
CREATE POLICY members_only ON users AS RESTRICTIVE USING (
    fp.site() IS NULL OR EXISTS (SELECT 1 FROM fp.access_permissions a
        WHERE a.org_id=users.org_id AND a.user_id=users.id AND a.site_id=fp.site())
);
-- Organization slug lookup is the sole pre-authentication resolver.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY current_org ON organizations USING (id=fp.tenant());
CREATE FUNCTION resolve_org(code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path=pg_catalog,fp AS $$ SELECT id FROM fp.organizations WHERE slug=code $$;
REVOKE EXECUTE ON FUNCTION resolve_org(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_org(text) TO facepass_app;

GRANT SELECT ON organizations,admins TO facepass_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON users,sessions,login_limits,access_permissions,enrollment_tickets,
    face_templates TO facepass_app;
GRANT SELECT, INSERT, UPDATE ON model_versions,workplaces,devices,device_credentials TO facepass_app;
GRANT SELECT, INSERT, DELETE ON request_nonces TO facepass_app;
GRANT SELECT, INSERT ON device_sync_logs,access_logs,audit_logs TO facepass_app;
