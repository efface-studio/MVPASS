SET LOCAL search_path TO fp, pg_catalog;

-- Only grant the policy editor to plans already using rooms. No rules are
-- enabled by migration, and no existing reservation acquires a new deadline.
UPDATE organizations SET features=array_append(features,'room_rules'),
  revision=revision+1,updated_at=now()
  WHERE plan IN ('standard','institution') AND 'room'=ANY(features) AND NOT 'room_rules'=ANY(features);

CREATE TABLE booking_rules (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    resource_id uuid,
    kind text GENERATED ALWAYS AS ('room'::text) STORED,
    revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
    settings jsonb CHECK (jsonb_typeof(settings)='object'),
    UNIQUE NULLS NOT DISTINCT (org_id,site_id,resource_id),
    FOREIGN KEY (org_id,site_id) REFERENCES workplaces,
    FOREIGN KEY (org_id,site_id,resource_id,kind) REFERENCES resources(org_id,site_id,id,kind)
);
ALTER TABLE booking_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON booking_rules USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON booking_rules AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE(revision,settings) ON booking_rules TO facepass_app;

ALTER TABLE applications ADD COLUMN cancel_until bigint CHECK (cancel_until IS NULL OR
    (kind='room' AND cancel_until<=starts));
