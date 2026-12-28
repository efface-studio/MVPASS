-- NULL means a legacy sync. No legacy approval ever grants RGB.
ALTER TABLE fp.devices
    ADD COLUMN face_camera text CHECK (face_camera IN ('depth','rgb_challenge_v1','unavailable')),
    ADD COLUMN camera_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE fp.ios_face_trials
    ADD COLUMN camera text NOT NULL DEFAULT 'depth'
        CHECK (camera='depth' OR (camera='rgb_challenge_v1' AND version='0.5.8')),
    ADD COLUMN camera_revision bigint NOT NULL DEFAULT 0;

-- Keep both the latest report and the approved method in the compare-and-set
-- revision. A change back to a previous method requires a fresh approval.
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
             WHEN (c.moveface OR t.id IS NULL OR a.login IS NOT NULL OR d.face_camera='rgb_challenge_v1')
                  AND a.password_hash IS NULL
                  THEN 'account'
             WHEN d.face_camera='unavailable' THEN 'camera'
             WHEN d.platform='ipados' AND d.face_camera IS NULL AND d.ipad_depth IS NULL THEN 'ipad_update'
             WHEN d.platform='ipados' AND d.face_camera IS NULL AND NOT d.ipad_depth THEN 'ipad_camera'
             -- Only a reviewed MovePass pilot release can receive a new permit.
             -- The signed sync reports the marketing version, not the build number.
             WHEN NOT c.moveface AND d.app_version <> '0.5.8'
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
           jsonb_build_array(o.id, o.revision, w.id, w.name, d.id, d.name, d.state, a.login,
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
    WHERE (d.platform='ios' OR (d.platform='ipados' AND NOT c.moveface))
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

CREATE OR REPLACE VIEW fp.kiosk_face_status WITH (security_barrier=true) AS
    SELECT org_id,site_id,device_id,moveface,status,reason,expires,camera
    FROM control.face_devices
    WHERE org_id=fp.tenant() AND (fp.site() IS NULL OR site_id=fp.site());

-- Replace the old overload so there is no path that can approve RGB implicitly.
DROP FUNCTION control.change_face_device(uuid,uuid,uuid,uuid,text,date);
-- A null end date means stop. Always re-read the signed installation under
-- the same organization -> workplace -> device locks as the device API.
CREATE FUNCTION control.change_face_device(
    actor uuid, org uuid, workplace uuid, target_id uuid, expected text, last_day date,
    expected_camera text DEFAULT 'depth'
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    target control.face_devices%ROWTYPE;
    stamp bigint;
    deadline bigint;
    operation text;
BEGIN
    IF NOT EXISTS (SELECT FROM control.operators WHERE id=actor AND enabled) THEN RETURN 'denied'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended(org::text,309));
    PERFORM FROM fp.workplaces WHERE org_id=org AND id=workplace FOR SHARE;
    PERFORM FROM fp.devices d JOIN fp.device_credentials c
        ON (c.org_id,c.site_id,c.device_id)=(d.org_id,d.site_id,d.id)
        WHERE d.org_id=org AND d.site_id=workplace AND d.id=target_id FOR UPDATE OF d,c;
    IF NOT FOUND THEN RETURN 'missing'; END IF;
    PERFORM FROM fp.ios_face_trials WHERE org_id=org AND site_id=workplace AND device_id=target_id FOR UPDATE;
    SELECT * INTO target FROM control.face_devices
        WHERE org_id=org AND site_id=workplace AND device_id=target_id;
    IF NOT FOUND THEN RETURN 'missing'; END IF;
    IF target.revision IS DISTINCT FROM expected THEN RETURN 'stale'; END IF;

    stamp := floor(extract(epoch FROM clock_timestamp()))::bigint;
    IF last_day IS NULL THEN
        IF NOT target.can_stop THEN RETURN 'stale'; END IF;
        UPDATE fp.ios_face_trials SET stopped_at=stamp,scope_id=gen_random_uuid()
        WHERE org_id=org AND site_id=workplace AND device_id=target_id;
        operation := 'face.stopped';
    ELSE
        IF target.reason IS NOT NULL THEN RETURN 'blocked'; END IF;
        -- An old console can only grant the historical depth method.
        IF coalesce(target.camera,'depth') IS DISTINCT FROM expected_camera THEN RETURN 'camera'; END IF;
        IF NOT EXISTS (SELECT FROM control.face_dates WHERE last_day BETWEEN today AND latest)
            THEN RETURN 'date'; END IF;
        deadline := extract(epoch FROM ((last_day + 1)::timestamp AT TIME ZONE 'Asia/Seoul'))::bigint;
        IF deadline <= stamp THEN RETURN 'date'; END IF;
        IF target.status='active' AND target.expires=deadline THEN RETURN 'unchanged'; END IF;
        operation := CASE WHEN target.expires IS NULL THEN 'face.approved'
                          WHEN target.status <> 'active' THEN 'face.reapproved'
                          WHEN deadline > target.expires THEN 'face.extended'
                          ELSE 'face.shortened' END;
        INSERT INTO fp.ios_face_trials(org_id,site_id,device_id,key_hash,version,starts,expires,
                                      camera,camera_revision)
            SELECT org,workplace,target_id,sha256(c.public_key),target.app_version,stamp,deadline,
                   expected_camera,d.camera_revision
            FROM fp.device_credentials c JOIN fp.devices d
                ON (d.org_id,d.site_id,d.id)=(c.org_id,c.site_id,c.device_id)
            WHERE c.org_id=org AND c.site_id=workplace AND c.device_id=target_id
        ON CONFLICT(org_id,site_id,device_id) DO UPDATE SET
            key_hash=excluded.key_hash,version=excluded.version,starts=excluded.starts,
            camera=excluded.camera,camera_revision=excluded.camera_revision,
            expires=excluded.expires,stopped_at=NULL,scope_id=gen_random_uuid();
    END IF;

    -- A consent screen opened before the change must not authorize a later date.
    UPDATE fp.operator_keys SET grant_hash=NULL,grant_until=NULL
        WHERE org_id=org AND site_id=workplace AND device_id=target_id;
    DELETE FROM fp.terminal_members
        WHERE org_id=org AND site_id=workplace AND device_id=target_id AND face_only;
    INSERT INTO control.changes(operator_id,org_id,action,snapshot) VALUES
        (actor,org,operation,jsonb_build_object('device_id',target_id,'site_id',workplace,
            'device',target.device,'site',target.site,'app_version',target.app_version,
            'camera',CASE WHEN target.moveface THEN NULL WHEN last_day IS NULL
                          THEN target.approved_camera ELSE expected_camera END,
            'previous_expires',target.expires,'expires',deadline));
    RETURN operation;
END $$;
REVOKE ALL ON FUNCTION control.change_face_device(uuid,uuid,uuid,uuid,text,date,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.change_face_device(uuid,uuid,uuid,uuid,text,date,text) TO facepass_control;
