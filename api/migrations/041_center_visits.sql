SET LOCAL search_path TO fp,pg_catalog;

-- Keep the confirmed room and program for the visit separate from the
-- reservation. Retrospective corrections must not rewrite a member's booking.
ALTER TABLE resources ADD COLUMN center_program text
    CHECK(center_program IS NULL OR (kind='room' AND length(center_program) BETWEEN 1 AND 80));
GRANT UPDATE(center_program) ON resources TO facepass_app;

CREATE TABLE center_visits (
    org_id uuid NOT NULL, site_id uuid NOT NULL, application_id uuid NOT NULL,
    resource_id uuid NOT NULL, kind text NOT NULL DEFAULT 'room' CHECK(kind='room'),
    room text NOT NULL, category text NOT NULL, program text NOT NULL,
    voided boolean NOT NULL DEFAULT false,
    PRIMARY KEY(org_id,site_id,application_id),
    FOREIGN KEY(org_id,site_id,application_id) REFERENCES applications ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,resource_id,kind) REFERENCES resources(org_id,site_id,id,kind)
);
CREATE INDEX center_visit_room ON center_visits(org_id,site_id,resource_id,application_id) WHERE NOT voided;
ALTER TABLE center_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE center_visits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON center_visits USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON center_visits AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE(resource_id,room,category,program,voided) ON center_visits TO facepass_app;
