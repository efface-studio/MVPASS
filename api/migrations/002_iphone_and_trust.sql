-- iPhones and iPads have separate camera, security and hardware approval records.
ALTER TABLE fp.devices DROP CONSTRAINT devices_platform_check;
ALTER TABLE fp.devices ADD CONSTRAINT devices_platform_check
    CHECK (platform IN ('android','ipados','ios'));

-- Last accepted proof or a later revocation cutoff. Never clear this on resume.
ALTER TABLE fp.device_credentials ADD COLUMN integrity_floor bigint NOT NULL DEFAULT -1;
CREATE INDEX login_reset ON fp.login_limits(org_id,reset_at);
CREATE INDEX sessions_expire ON fp.sessions(org_id,expires_at);
CREATE INDEX audit_site_recent ON fp.audit_logs(org_id,site_id,created_at DESC);
