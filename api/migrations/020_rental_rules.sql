SET LOCAL search_path TO fp, pg_catalog;

UPDATE organizations SET features=array_append(features,'item_rules'),
    revision=revision+1,updated_at=now()
    WHERE plan IN ('standard','institution') AND 'item'=ANY(features)
      AND NOT 'item_rules'=ANY(features);

CREATE TABLE rental_rules (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    kind text GENERATED ALWAYS AS ('item'::text) STORED,
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    settings jsonb CHECK (jsonb_typeof(settings)='object'),
    PRIMARY KEY (org_id,site_id,resource_id),
    FOREIGN KEY (org_id,site_id,resource_id,kind) REFERENCES resources(org_id,site_id,id,kind)
);
ALTER TABLE rental_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE rental_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON rental_rules USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON rental_rules AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE(revision,settings) ON rental_rules TO facepass_app;

-- One optional companion, always one unit. Keep the handover terms as a
-- snapshot so changes to a catalogue never rewrite a loan in progress.
ALTER TABLE applications
    ADD COLUMN rental jsonb CHECK (kind='item' AND jsonb_typeof(rental)='object' OR rental IS NULL),
    ADD COLUMN linked_id uuid,
    ADD COLUMN pickup_until bigint,
    ADD CHECK (linked_id IS NULL OR (linked_id<>resource_id AND rental IS NOT NULL)),
    ADD CHECK (pickup_until IS NULL OR (rental IS NOT NULL AND pickup_until>starts)),
    ADD FOREIGN KEY (org_id,site_id,linked_id,kind) REFERENCES resources(org_id,site_id,id,kind);
CREATE INDEX application_companions ON applications(org_id,site_id,linked_id,starts,ends)
    WHERE linked_id IS NOT NULL AND state IN ('approved','in_use');
GRANT UPDATE(ends) ON applications TO facepass_app;
