-- Preserve the existing pilot IDs, enrollment foreign keys and consent dates.
-- The locked approval function rechecks this security-barrier view and the
-- operator's explicit RGB choice before writing any permit.
ALTER TABLE fp.ios_face_trials
    DROP CONSTRAINT ios_face_trials_check,
    ADD CONSTRAINT face_trial_camera_version CHECK (
        camera='depth' OR (camera='rgb_challenge_v1' AND version IN ('0.5.8','0.6.5'))
    );

CREATE OR REPLACE VIEW control.face_devices WITH (security_barrier=true) AS
WITH devices AS (
    SELECT o.id AS org_id, o.name AS organization, o.slug, w.id AS site_id, w.name AS site,
           d.id AS device_id, d.name AS device, d.platform, a.login, d.app_version, d.last_seen,
           c.moveface, t.starts, t.expires, t.stopped_at, d.face_camera AS camera,
           CASE WHEN NOT c.moveface THEN t.camera END AS approved_camera,
           t.id IS NOT NULL AND t.stopped_at IS NULL AND t.expires > stamp AS can_stop,
           CASE
             WHEN NOT o.enabled THEN 'organization'
             WHEN NOT o.features @> ARRAY['kiosk','people','member','kiosk_login','face'] THEN 'features'
             WHEN NOT w.enabled OR w.deleted_at IS NOT NULL THEN 'site'
             WHEN w.model_version IS NOT NULL THEN 'model'
             WHEN d.state = 'blocked' THEN 'blocked'
             WHEN d.state <> 'paired' OR c.public_key IS NULL OR d.app_version IS NULL
                  THEN 'connect'
             WHEN (c.moveface OR t.id IS NULL OR a.login IS NOT NULL
                   OR d.platform='android' OR d.face_camera='rgb_challenge_v1')
                  AND a.password_hash IS NULL
                  THEN 'account'
             WHEN d.platform='android' AND d.app_version <> '0.6.5' THEN 'android_update'
             WHEN d.platform='android' AND d.face_camera IS DISTINCT FROM 'rgb_challenge_v1' THEN 'camera'
             WHEN d.face_camera='unavailable' THEN 'camera'
             WHEN d.platform='ipados' AND d.face_camera IS NULL AND d.ipad_depth IS NULL THEN 'ipad_update'
             WHEN d.platform='ipados' AND d.face_camera IS NULL AND NOT d.ipad_depth THEN 'ipad_camera'
             -- Only a reviewed MovePass pilot release can receive a new permit.
             -- The signed sync reports the marketing version, not the build number.
             WHEN d.platform IN ('ios','ipados') AND NOT c.moveface AND d.app_version <> '0.5.8'
                  AND (d.face_camera='rgb_challenge_v1' OR t.version IS DISTINCT FROM d.app_version
                       OR t.key_hash IS DISTINCT FROM sha256(c.public_key))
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
             WHEN t.key_hash <> sha256(c.public_key) OR t.version <> d.app_version
                  OR t.camera <> coalesce(d.face_camera,'depth') OR t.camera_revision <> d.camera_revision
                  THEN 'changed'
             ELSE 'active'
           END AS permit,
           jsonb_build_array(o.id, o.revision, w.id, w.name, d.id, d.name, d.platform, d.state, a.login,
               c.moveface, sha256(c.public_key), d.app_version, t.id, t.scope_id,
               t.starts, t.expires, t.stopped_at, d.face_camera, d.camera_revision,
               t.camera, t.camera_revision) AS binding
    FROM fp.devices d
    JOIN fp.organizations o ON o.id=d.org_id
    JOIN fp.workplaces w ON (w.org_id,w.id)=(d.org_id,d.site_id)
    JOIN fp.device_credentials c ON (c.org_id,c.site_id,c.device_id)=(d.org_id,d.site_id,d.id)
    LEFT JOIN fp.kiosk_accounts a ON (a.org_id,a.site_id,a.device_id)=(d.org_id,d.site_id,d.id)
    LEFT JOIN fp.ios_face_trials t ON (t.org_id,t.site_id,t.device_id)=(d.org_id,d.site_id,d.id)
    CROSS JOIN (SELECT floor(extract(epoch FROM statement_timestamp()))::bigint AS stamp) clock
    WHERE (d.platform='ios' OR (d.platform='ipados' AND NOT c.moveface)
        -- Ordinary Android installations never enter the approval queue. Keep
        -- an existing pilot visible for revocation after a version change.
        OR (d.platform='android' AND NOT c.moveface AND (
            (d.app_version='0.6.5' AND d.face_camera IS NOT NULL)
            OR (t.camera='rgb_challenge_v1' AND t.version='0.6.5')
        )))
      AND d.purpose='attendance' AND NOT d.local_sync
      AND d.state NOT IN ('wipe','wiped')
      AND (c.moveface OR t.id IS NOT NULL OR a.password_hash IS NOT NULL)
)
SELECT org_id, organization, slug, site_id, site, device_id, device, login, app_version,
       last_seen, moveface, starts, expires, stopped_at, can_stop, reason,
       CASE WHEN reason IS NOT NULL THEN 'unavailable' ELSE permit END AS status,
       encode(sha256(convert_to(jsonb_build_array(binding,reason,permit)::text,'UTF8')),'hex') AS revision,
       platform, camera, approved_camera
FROM devices;
