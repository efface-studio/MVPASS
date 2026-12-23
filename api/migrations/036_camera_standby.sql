SET LOCAL search_path TO fp, pg_catalog;

-- Preserve existing readings. A camera which has never been requested in
-- this session is neither a hardware failure nor proof of camera readiness.
ALTER TABLE devices
    DROP CONSTRAINT devices_health_check,
    ADD CONSTRAINT devices_health_check
        CHECK (health IN ('ok', 'thermal', 'memory', 'camera', 'standby'));
