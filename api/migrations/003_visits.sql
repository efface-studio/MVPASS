SET LOCAL search_path TO fp, pg_catalog;

ALTER TABLE devices ADD COLUMN purpose text NOT NULL DEFAULT 'access'
    CHECK (purpose IN ('attendance','reservation','access'));
ALTER TABLE devices ALTER COLUMN purpose SET DEFAULT 'attendance';
ALTER TABLE users ADD COLUMN affiliation text NOT NULL DEFAULT '';
ALTER TABLE access_permissions ADD COLUMN service_only boolean NOT NULL DEFAULT false;

-- During a single authorized transaction the kiosk can insert exactly one new
-- identity before creating its site membership. Existing users remain site-scoped.
ALTER POLICY members_only ON users WITH CHECK (
    fp.site() IS NULL OR id::text = current_setting('fp.registration',true)
);

CREATE TABLE operator_keys (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL,
    admin_id uuid NOT NULL, key_hash bytea NOT NULL, expires_at bigint NOT NULL,
    valid_until bigint NOT NULL, failures integer NOT NULL DEFAULT 0,
    grant_hash bytea, grant_until bigint,
    PRIMARY KEY (org_id,device_id),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id),
    FOREIGN KEY (org_id,admin_id) REFERENCES admins(org_id,id)
);
CREATE TABLE reservations (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL, service text NOT NULL,
    starts bigint NOT NULL, ends bigint NOT NULL CHECK (ends>starts),
    created_at timestamptz NOT NULL DEFAULT now(), canceled_at timestamptz,
    PRIMARY KEY(org_id,site_id,id),
    FOREIGN KEY(org_id,site_id) REFERENCES workplaces
);
CREATE INDEX reservations_window ON reservations(org_id,site_id,user_id,starts,ends)
    WHERE canceled_at IS NULL;
CREATE TABLE visits (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL, device_id uuid, admin_id uuid, event_id uuid, reservation_id uuid,
    day date NOT NULL, moment bigint NOT NULL, purpose text NOT NULL,
    method text NOT NULL CHECK(method IN ('face','operator')),
    mode text NOT NULL CHECK(mode IN ('online','offline')),
    seal bytea NOT NULL,
    PRIMARY KEY (org_id,id),
    FOREIGN KEY(org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id),
    FOREIGN KEY(org_id,admin_id) REFERENCES admins,
    FOREIGN KEY(org_id,site_id,reservation_id) REFERENCES reservations,
    CHECK ((method='operator' AND admin_id IS NOT NULL AND device_id IS NULL AND event_id IS NULL
             AND mode='online') OR
            (method='face' AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL)),
    CHECK ((purpose='attendance' AND reservation_id IS NULL) OR
           (purpose='reservation' AND reservation_id IS NOT NULL AND mode='online'))
);
CREATE UNIQUE INDEX attendance_once ON visits(org_id,site_id,user_id,day) WHERE purpose='attendance';
CREATE UNIQUE INDEX redemption_once ON visits(org_id,site_id,reservation_id) WHERE reservation_id IS NOT NULL;
CREATE UNIQUE INDEX visit_event ON visits(org_id,device_id,event_id) WHERE event_id IS NOT NULL;
CREATE INDEX visits_summary ON visits(org_id,day,site_id,purpose);
CREATE INDEX visits_recent ON visits(org_id,moment DESC,id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['visits','reservations','operator_keys'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT ON visits TO facepass_app;
GRANT SELECT,INSERT,UPDATE(canceled_at) ON reservations TO facepass_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON operator_keys TO facepass_app;
