-- Include account-bound iPhones after pairing. Approval still requires an
-- explicit operator action using the key, site and version under the 049 locks.
CREATE OR REPLACE VIEW control.face_devices WITH (security_barrier=true) AS
WITH devices AS (
    SELECT o.id AS org_id, o.name AS organization, o.slug, w.id AS site_id, w.name AS site,
           d.id AS device_id, d.name AS device, a.login, d.app_version, d.last_seen,
           c.moveface, t.starts, t.expires, t.stopped_at,
           t.id IS NOT NULL AND t.stopped_at IS NULL AND t.expires > stamp AS can_stop,
           CASE
             WHEN NOT o.enabled THEN 'organization'
             WHEN NOT o.features @> ARRAY['kiosk','people','member','kiosk_login','face'] THEN 'features'
             WHEN NOT w.enabled OR w.deleted_at IS NOT NULL THEN 'site'
             WHEN w.model_version IS NOT NULL THEN 'model'
             WHEN d.state = 'blocked' THEN 'blocked'
             WHEN d.state <> 'paired' OR c.public_key IS NULL OR d.app_version IS NULL
                  THEN 'connect'
             WHEN (c.moveface OR t.id IS NULL OR a.login IS NOT NULL) AND a.password_hash IS NULL
                  THEN 'account'
             -- Only a reviewed MovePass pilot release can receive a new permit.
             -- The signed sync reports the marketing version, not the build number.
             WHEN NOT c.moveface AND d.app_version <> '0.5.8'
                  AND (t.version IS DISTINCT FROM d.app_version OR t.key_hash IS DISTINCT FROM sha256(c.public_key))
                  THEN 'unsupported'
             WHEN length(d.app_version) NOT BETWEEN 1 AND 64
                  OR (c.moveface AND d.app_version !~ '^moveface-[0-9]+([.][0-9]+){0,2}-[0-9]+$')
                  THEN 'build'
             WHEN t.stopped_at IS NULL AND t.starts > stamp THEN 'scheduled'
           END AS reason,
           CASE
             WHEN t.id IS NULL THEN 'pending'
             WHEN t.stopped_at IS NOT NULL THEN 'stopped'
             WHEN t.expires <= stamp THEN 'expired'
             WHEN t.key_hash <> sha256(c.public_key) OR t.version <> d.app_version THEN 'changed'
             ELSE 'active'
           END AS permit,
           jsonb_build_array(o.id, o.revision, w.id, w.name, d.id, d.name, d.state, a.login,
               c.moveface, sha256(c.public_key), d.app_version, t.id, t.scope_id,
               t.starts, t.expires, t.stopped_at) AS binding
    FROM fp.devices d
    JOIN fp.organizations o ON o.id=d.org_id
    JOIN fp.workplaces w ON (w.org_id,w.id)=(d.org_id,d.site_id)
    JOIN fp.device_credentials c ON (c.org_id,c.site_id,c.device_id)=(d.org_id,d.site_id,d.id)
    LEFT JOIN fp.kiosk_accounts a ON (a.org_id,a.site_id,a.device_id)=(d.org_id,d.site_id,d.id)
    LEFT JOIN fp.ios_face_trials t ON (t.org_id,t.site_id,t.device_id)=(d.org_id,d.site_id,d.id)
    CROSS JOIN (SELECT floor(extract(epoch FROM statement_timestamp()))::bigint AS stamp) clock
    WHERE d.platform='ios' AND d.purpose='attendance' AND NOT d.local_sync
      AND d.state NOT IN ('wipe','wiped')
      AND (c.moveface OR t.id IS NOT NULL OR a.password_hash IS NOT NULL)
)
SELECT org_id, organization, slug, site_id, site, device_id, device, login, app_version,
       last_seen, moveface, starts, expires, stopped_at, can_stop, reason,
       CASE WHEN reason IS NOT NULL THEN 'unavailable' ELSE permit END AS status,
       encode(sha256(convert_to(jsonb_build_array(binding,reason,permit)::text,'UTF8')),'hex') AS revision
FROM devices;

-- Show the same decision to the institution without exposing the platform
-- view, signing material, approval revision, or any member information.
CREATE VIEW fp.kiosk_face_status WITH (security_barrier=true) AS
    SELECT org_id,site_id,device_id,moveface,status,reason,expires
    FROM control.face_devices
    WHERE org_id=fp.tenant() AND (fp.site() IS NULL OR site_id=fp.site());
REVOKE ALL ON fp.kiosk_face_status FROM PUBLIC;
GRANT SELECT ON fp.kiosk_face_status TO facepass_app;
