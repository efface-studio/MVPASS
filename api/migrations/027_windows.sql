SET LOCAL search_path TO fp, pg_catalog;

-- Windows is an online attendance and front-desk terminal. A camera does
-- not qualify a device for biometric model access or offline leases.
ALTER TABLE devices DROP CONSTRAINT devices_platform_check;
ALTER TABLE devices ADD CONSTRAINT devices_platform_check CHECK (
    platform IN ('android', 'ipados', 'ios')
    OR (platform = 'windows' AND purpose = 'attendance' AND NOT local_sync)
);
