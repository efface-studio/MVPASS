-- Retention work must not scan all visits or take locks across tenants.
SET LOCAL search_path TO fp, pg_catalog;
CREATE INDEX local_retention_due ON local_members(org_id, expires_at, site_id);
CREATE INDEX local_visits_by_user ON visits(org_id,site_id,device_id,user_id)
    WHERE method IN ('local_face','local_operator');
