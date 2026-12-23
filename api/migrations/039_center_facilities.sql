SET LOCAL search_path TO fp,pg_catalog;

ALTER TABLE resources
    ADD COLUMN center_category text,
    ADD COLUMN center_max_hours int CHECK(center_max_hours BETWEEN 1 AND 12),
    ADD CONSTRAINT center_room_policy CHECK (
        (center_category IS NULL AND center_max_hours IS NULL)
        OR (kind='room' AND center_category IS NOT NULL AND center_max_hours IS NOT NULL));
GRANT UPDATE(center_category,center_max_hours) ON resources TO facepass_app;

CREATE TABLE center_blocks (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    resource_id uuid NOT NULL, kind text NOT NULL DEFAULT 'room' CHECK (kind='room'),
    starts bigint NOT NULL, ends bigint NOT NULL CHECK(ends>starts),
    reason text NOT NULL CHECK(reason IN ('club','festival','rental','closed')),
    detail text NOT NULL DEFAULT '',
    PRIMARY KEY(org_id,site_id,id),
    FOREIGN KEY(org_id,site_id,resource_id,kind) REFERENCES resources(org_id,site_id,id,kind)
);
CREATE INDEX center_blocks_schedule ON center_blocks(org_id,site_id,resource_id,ends);

-- Preserve the original reservation, and take a separate anonymizable snapshot
-- at check-in. A subject is random, never a membership number or a birthday.
CREATE TABLE center_participants (
    org_id uuid NOT NULL, site_id uuid NOT NULL, application_id uuid NOT NULL, subject uuid NOT NULL,
    actual boolean NOT NULL, leader boolean NOT NULL,
    age_band text, gender text, resident boolean,
    PRIMARY KEY(org_id,site_id,application_id,actual,subject),
    FOREIGN KEY(org_id,site_id,application_id) REFERENCES applications ON DELETE CASCADE,
    CHECK ((actual AND age_band IS NOT NULL AND age_band IN ('infant','primary','middle','high','youth','adult')
            AND gender IS NOT NULL AND gender IN ('남','여') AND resident IS NOT NULL)
        OR (NOT actual AND age_band IS NULL AND gender IS NULL AND resident IS NULL))
);
CREATE UNIQUE INDEX center_leader ON center_participants(org_id,site_id,application_id,actual) WHERE leader;
CREATE INDEX center_person_periods ON center_participants(org_id,site_id,subject,actual,application_id);
CREATE INDEX center_usage_time ON applications(org_id,site_id,started_at)
    WHERE kind='room' AND started_at IS NOT NULL;

CREATE TABLE center_corrections (
    org_id uuid NOT NULL, site_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
    application_id uuid NOT NULL, actor_id uuid NOT NULL, changed_at bigint NOT NULL,
    detail_box bytea NOT NULL,
    PRIMARY KEY(org_id,site_id,id),
    FOREIGN KEY(org_id,site_id,application_id) REFERENCES applications
);
CREATE INDEX center_record_changes ON center_corrections(org_id,site_id,application_id,changed_at);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['center_blocks','center_participants','center_corrections'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT,DELETE ON center_blocks,center_participants TO facepass_app;
GRANT SELECT,INSERT ON center_corrections TO facepass_app;
