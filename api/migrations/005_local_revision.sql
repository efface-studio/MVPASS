-- Per-device dirty marker, separate from the production model/lease revision.
-- Never transmit a whole local list on an unchanged heartbeat.
SET LOCAL search_path TO fp, pg_catalog;
ALTER TABLE devices ADD COLUMN local_revision bigint NOT NULL DEFAULT 1 CHECK (local_revision > 0);

CREATE FUNCTION flag_local_directory() RETURNS trigger LANGUAGE plpgsql
    SET search_path=pg_catalog,fp AS $$
DECLARE person uuid; site uuid;
BEGIN
    IF TG_TABLE_NAME = 'users' THEN
        person := NEW.id;
    ELSE
        person := NEW.user_id;
        site := NEW.site_id;
    END IF;
    UPDATE fp.devices d SET local_revision=d.local_revision+1
    FROM fp.local_members m
    WHERE m.org_id=NEW.org_id AND m.user_id=person
      AND (site IS NULL OR m.site_id=site)
      AND (d.org_id,d.site_id,d.id)=(m.org_id,m.site_id,m.device_id)
      AND d.local_sync AND d.state <> 'wiped';
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION flag_local_directory() FROM PUBLIC;
CREATE TRIGGER local_person_changes AFTER UPDATE OF name,affiliation,enabled ON users
    FOR EACH ROW EXECUTE FUNCTION flag_local_directory();
CREATE TRIGGER local_permission_changes AFTER UPDATE OF enabled,starts,ends ON access_permissions
    FOR EACH ROW EXECUTE FUNCTION flag_local_directory();
CREATE TRIGGER local_removals AFTER UPDATE OF retired ON local_members
    FOR EACH ROW WHEN (NEW.retired IS DISTINCT FROM OLD.retired) EXECUTE FUNCTION flag_local_directory();
CREATE TRIGGER local_admin_visits AFTER INSERT ON visits
    FOR EACH ROW WHEN (NEW.purpose='attendance' AND NEW.method IN ('operator','face'))
    EXECUTE FUNCTION flag_local_directory();
CREATE INDEX local_member_lookup ON local_members(org_id,user_id,site_id);
CREATE INDEX local_expiry ON local_members(org_id,expires_at) WHERE NOT retired;
