SET LOCAL search_path TO fp, pg_catalog;

-- No business is opened for external applications by the migration.
CREATE TABLE application_portals (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    key_id uuid NOT NULL DEFAULT gen_random_uuid(),
    enabled boolean NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,site_id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE TABLE resources (
    org_id uuid NOT NULL, site_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('room','item')),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    units int NOT NULL CHECK (units BETWEEN 1 AND 100000),
    enabled boolean NOT NULL DEFAULT true,
    PRIMARY KEY (org_id,site_id,id),
    UNIQUE (org_id,site_id,id,kind),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE UNIQUE INDEX resource_name ON resources(org_id,site_id,kind,lower(name));

CREATE TABLE applications (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('room','visitor','item')),
    resource_id uuid, resource_name text,
    starts bigint NOT NULL, ends bigint NOT NULL CHECK (ends > starts),
    quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
    state text NOT NULL CHECK (state IN ('pending','approved','in_use','completed','declined','canceled')),
    source text NOT NULL CHECK (source IN ('public','admin')),
    receipt_hash bytea NOT NULL CHECK (octet_length(receipt_hash)=32),
    request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
    contact_box bytea,
    consent_version text NOT NULL,
    submitted_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    started_at bigint, finished_at bigint,
    PRIMARY KEY (org_id,site_id,id),
    UNIQUE (org_id,site_id,receipt_hash),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY (org_id,site_id,resource_id,kind) REFERENCES resources(org_id,site_id,id,kind),
    CHECK ((kind='visitor' AND resource_id IS NULL AND resource_name IS NULL AND quantity=1)
        OR (kind<>'visitor' AND resource_id IS NOT NULL AND resource_name IS NOT NULL)),
    CHECK ((state IN ('in_use','completed')) = (started_at IS NOT NULL)),
    CHECK ((state='completed') = (finished_at IS NOT NULL)),
    CHECK (finished_at IS NULL OR finished_at>=started_at)
);
CREATE INDEX applications_recent ON applications(org_id,site_id,kind,submitted_at DESC,id);
CREATE INDEX applications_schedule ON applications(org_id,site_id,resource_id,starts,ends)
    WHERE state IN ('approved','in_use');
CREATE INDEX applications_cleanup ON applications(org_id,ends) WHERE contact_box IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['application_portals','resources','applications'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE(key_id,enabled,changed_at) ON application_portals TO facepass_app;
GRANT SELECT,INSERT,UPDATE(name,units,enabled) ON resources TO facepass_app;
GRANT SELECT,INSERT,UPDATE(state,updated_at,started_at,finished_at,contact_box) ON applications TO facepass_app;
