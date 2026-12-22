SET LOCAL search_path TO fp, pg_catalog;

CREATE TABLE site_forms (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('signup','room','item')),
    fields jsonb NOT NULL CHECK (jsonb_typeof(fields)='array'),
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    PRIMARY KEY (org_id,site_id,kind),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE TABLE signup_answers (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid NOT NULL,
    answer_box bytea NOT NULL,
    PRIMARY KEY (org_id,site_id,user_id),
    FOREIGN KEY (org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE
);
CREATE TABLE events (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    location text NOT NULL,
    starts bigint NOT NULL,
    ends bigint NOT NULL CHECK (ends>starts),
    units integer NOT NULL CHECK (units BETWEEN 1 AND 100000),
    enabled boolean NOT NULL,
    photo text CHECK (photo IN ('seminar-room','robot-workshop','wireless-mic')),
    fields jsonb NOT NULL CHECK (jsonb_typeof(fields)='array'),
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    PRIMARY KEY (org_id,site_id,id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE INDEX events_current ON events(org_id,site_id,ends) WHERE enabled;

-- Keep existing appointments identifiable. Only an event-backed record can use
-- the new single-step event registration and attendance transitions.
ALTER TABLE applications
    ADD COLUMN event_id uuid,
    ADD COLUMN event_name text,
    ADD COLUMN event_location text,
    ADD CHECK ((event_id IS NULL) = (event_name IS NULL) AND (event_id IS NULL) = (event_location IS NULL)),
    ADD FOREIGN KEY (org_id,site_id,event_id) REFERENCES events,
    ADD CONSTRAINT attendance_event CHECK (event_id IS NULL OR
        (kind='visitor' AND state IN ('approved','completed','canceled')));
CREATE INDEX event_applications ON applications(org_id,site_id,event_id,state)
    WHERE event_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['site_forms','signup_answers','events'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE(fields,revision) ON site_forms TO facepass_app;
GRANT SELECT,INSERT ON signup_answers TO facepass_app;
GRANT SELECT,INSERT,UPDATE(name,location,starts,ends,units,photo,enabled,fields,revision) ON events TO facepass_app;
