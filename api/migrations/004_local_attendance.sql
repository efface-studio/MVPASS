-- Explicitly commissioned, report-only attendance. No face data leaves the device.
SET LOCAL search_path TO fp, pg_catalog;

ALTER TABLE devices ADD COLUMN local_sync boolean NOT NULL DEFAULT false;
ALTER TABLE devices ADD CONSTRAINT local_attendance_devices
    CHECK (NOT local_sync OR (platform IN ('ios','ipados') AND purpose='attendance'));

CREATE TABLE local_members (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL,
    local_id uuid NOT NULL, user_id uuid NOT NULL,
    agreed_at bigint NOT NULL, expires_at bigint NOT NULL CHECK(expires_at>agreed_at),
    retired boolean NOT NULL DEFAULT false,
    PRIMARY KEY(org_id,site_id,device_id,local_id),
    UNIQUE(org_id,site_id,user_id),
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id)
);
-- Keep a pseudonymous tombstone after a profile is deleted. Replayed reports
-- must never re-create the deleted person's membership.
ALTER TABLE local_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON local_members USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON local_members AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
GRANT SELECT,INSERT,UPDATE(retired) ON local_members TO facepass_app;

ALTER TABLE visits DROP CONSTRAINT visits_method_check, DROP CONSTRAINT visits_check;
ALTER TABLE visits ADD CONSTRAINT visit_source CHECK (
  (method='operator' AND admin_id IS NOT NULL AND device_id IS NULL AND event_id IS NULL AND mode='online')
  OR (method='face' AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL)
  OR (method IN ('local_face','local_operator') AND admin_id IS NULL AND device_id IS NOT NULL
      AND event_id IS NOT NULL AND purpose='attendance' AND mode='offline')
);
