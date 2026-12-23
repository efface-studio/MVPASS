SET LOCAL search_path TO fp,pg_catalog;

-- Operations are tenant configuration, never keyed by host name or organization name.
ALTER TABLE organizations ADD COLUMN operations jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(operations)='object');
GRANT UPDATE(operations) ON organizations TO facepass_control;

-- Preserve the period originally presented to the applicant.
ALTER TABLE web_members ADD COLUMN pending_days integer NOT NULL DEFAULT 30
    CHECK(pending_days BETWEEN 1 AND 30);
ALTER TABLE center_profiles ADD COLUMN linked boolean NOT NULL DEFAULT false;
GRANT UPDATE(detail_box) ON center_profiles TO facepass_app;

-- Existing account holders can provide the additional information voluntarily.
-- Never replace the login, permissions or staff-managed user record on upgrade.
CREATE TABLE center_pending (
   org_id uuid NOT NULL,site_id uuid NOT NULL,account_id uuid NOT NULL,
   request_box bytea NOT NULL, requested_at bigint NOT NULL,expires_at bigint NOT NULL,
   PRIMARY KEY(org_id,site_id,account_id),
   FOREIGN KEY(org_id,site_id,account_id) REFERENCES web_members ON DELETE CASCADE
);
ALTER TABLE center_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE center_pending FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON center_pending USING(org_id=fp.tenant()) WITH CHECK(org_id=fp.tenant());
CREATE POLICY site_only ON center_pending AS RESTRICTIVE USING(fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,DELETE ON center_pending TO facepass_app;

-- Keep historical geography and age cutoffs separate after settings change.
ALTER TABLE center_visits ADD COLUMN area text NOT NULL DEFAULT '관내',
    ADD COLUMN age_limits int[] NOT NULL DEFAULT ARRAY[7,13,16,19,24]
        CHECK(cardinality(age_limits)=5);

-- A reservation in progress must still have an available check-in pathway.
-- Ordinary existing rooms, accounts, and historical bookings do not prevent opt-in.
CREATE OR REPLACE FUNCTION control.can_change_center() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
   SELECT fp.tenant() IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM fp.applications a WHERE a.org_id=fp.tenant() AND a.kind='room'
       AND a.conditions->>'center'='true' AND
       (a.state='in_use' OR (a.state='approved' AND coalesce(a.deadline,a.ends)>extract(epoch FROM now())))
   )
$$;
