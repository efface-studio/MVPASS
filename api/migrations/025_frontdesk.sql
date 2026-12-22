SET LOCAL search_path TO fp, pg_catalog;

UPDATE organizations SET features=array_append(features,'frontdesk'),
    revision=revision+1,updated_at=now()
    WHERE plan IN ('standard','institution') AND 'onsite'=ANY(features)
        AND NOT 'frontdesk'=ANY(features);

-- Every operational option is off until the site explicitly enables it.
CREATE TABLE desk_settings (
    org_id uuid NOT NULL, site_id uuid NOT NULL, revision integer NOT NULL DEFAULT 1,
    settings jsonb NOT NULL CHECK(jsonb_typeof(settings)='object'),
    PRIMARY KEY (org_id,site_id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces
);
CREATE TABLE desk_visits (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    device_id uuid NOT NULL, request_id uuid NOT NULL,
    member_id uuid, event_id uuid,
    entered bigint NOT NULL, expires bigint NOT NULL, departed bigint,
    headcount integer NOT NULL CHECK (headcount BETWEEN 1 AND 1000),
    distribution jsonb CHECK (distribution IS NULL OR jsonb_typeof(distribution)='array'),
    ticket_digest bytea CHECK (ticket_digest IS NULL OR octet_length(ticket_digest)=32),
    PRIMARY KEY (org_id,site_id,id),
    UNIQUE (org_id,site_id,device_id,request_id),
    UNIQUE (org_id,site_id,ticket_digest),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id),
    FOREIGN KEY (org_id,site_id,member_id) REFERENCES access_permissions ON DELETE SET NULL (member_id),
    FOREIGN KEY (org_id,site_id,event_id) REFERENCES events,
    CHECK (expires>entered AND (departed IS NULL OR departed>=entered)),
    CHECK (event_id IS NULL OR (departed=entered AND ticket_digest IS NULL))
);
CREATE INDEX desk_active ON desk_visits(org_id,site_id,expires) WHERE departed IS NULL;
CREATE INDEX desk_member ON desk_visits(org_id,site_id,member_id,entered) WHERE member_id IS NOT NULL;
CREATE INDEX desk_event ON desk_visits(org_id,site_id,event_id) WHERE event_id IS NOT NULL;
CREATE INDEX desk_daily ON desk_visits(org_id,site_id,entered DESC);

-- Replays use a device-bound digest. Only a non-personal result is retained.
CREATE TABLE desk_results (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL,
    request_id uuid NOT NULL, stamp bytea NOT NULL CHECK(octet_length(stamp)=32),
    expires bigint NOT NULL, revision bigint NOT NULL, outcome jsonb NOT NULL,
    PRIMARY KEY (org_id,site_id,device_id,request_id),
    FOREIGN KEY (org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id) ON DELETE CASCADE
);
CREATE INDEX desk_expiry ON desk_results(org_id,site_id,expires);

ALTER TABLE events
    ADD COLUMN wait_limit integer NOT NULL DEFAULT 0 CHECK(wait_limit BETWEEN 0 AND 10000),
    ADD COLUMN group_checkin boolean NOT NULL DEFAULT false;
ALTER TABLE applications
    DROP CONSTRAINT attendance_event,
    ADD COLUMN queued_at timestamptz,
    ADD COLUMN ticket_digest bytea CHECK(ticket_digest IS NULL OR
        (source='kiosk' AND octet_length(ticket_digest)=32)),
    ADD UNIQUE(org_id,site_id,ticket_digest),
    ADD CONSTRAINT attendance_event CHECK (event_id IS NULL OR
        (kind='visitor' AND (state IN ('approved','completed','canceled')
        OR (state='pending' AND queued_at IS NOT NULL)))),
    ADD CHECK(queued_at IS NULL OR event_id IS NOT NULL);
CREATE INDEX event_queue ON applications(org_id,site_id,event_id,queued_at,id)
    WHERE state='pending' AND event_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['desk_settings','desk_visits','desk_results'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE(revision,settings) ON desk_settings TO facepass_app;
GRANT SELECT,INSERT,UPDATE(departed) ON desk_visits TO facepass_app;
GRANT SELECT,INSERT,DELETE ON desk_results TO facepass_app;
GRANT UPDATE(wait_limit,group_checkin) ON events TO facepass_app;
GRANT UPDATE(ticket_digest) ON applications TO facepass_app;
