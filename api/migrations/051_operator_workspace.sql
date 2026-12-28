SET LOCAL search_path TO fp, pg_catalog;

-- The same operator gets a different, opaque actor in each organization.
-- No tenant account, password, session or permission to read customer tables
-- is issued to the control role.
CREATE TABLE control.workspace_actors (
    org_id uuid NOT NULL REFERENCES fp.organizations,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    operator_id uuid NOT NULL REFERENCES control.operators,
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,operator_id)
);
ALTER TABLE control.workspace_actors ENABLE ROW LEVEL SECURITY;
CREATE POLICY selected_org ON control.workspace_actors TO facepass_control
    USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
GRANT SELECT, INSERT (org_id,operator_id) ON control.workspace_actors TO facepass_control;

-- A kiosk or a download can check its issuer without access to staff accounts.
CREATE VIEW fp.workspace_issuers WITH (security_barrier=true) AS
    SELECT a.org_id,a.id,o.enabled FROM control.workspace_actors a
    JOIN control.operators o ON o.id=a.operator_id
    WHERE a.org_id=fp.tenant();
GRANT SELECT ON fp.workspace_issuers TO facepass_app;

ALTER TABLE operator_keys
    ADD COLUMN platform_actor_id uuid,
    ALTER COLUMN admin_id DROP NOT NULL,
    ADD FOREIGN KEY(org_id,platform_actor_id) REFERENCES control.workspace_actors,
    ADD CONSTRAINT key_issuer CHECK (num_nonnulls(admin_id,platform_actor_id)=1);
ALTER TABLE install_links
    ADD COLUMN platform_actor_id uuid,
    ALTER COLUMN issuer DROP NOT NULL,
    ADD FOREIGN KEY(org_id,platform_actor_id) REFERENCES control.workspace_actors,
    ADD CONSTRAINT install_issuer CHECK (num_nonnulls(issuer,platform_actor_id)=1
        AND (platform_actor_id IS NULL OR site_id IS NULL));

ALTER TABLE visits
    ADD COLUMN platform_actor_id uuid,
    ADD FOREIGN KEY(org_id,platform_actor_id) REFERENCES control.workspace_actors,
    DROP CONSTRAINT visit_source;
ALTER TABLE visits ADD CONSTRAINT visit_source CHECK (
  (method='operator' AND num_nonnulls(admin_id,platform_actor_id)=1
      AND device_id IS NULL AND event_id IS NULL AND mode='online')
  OR (admin_id IS NULL AND platform_actor_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL AND
      (method='face' OR (purpose='attendance' AND
          (method IN ('local_face','local_operator') OR (method IN ('qr','kiosk_login') AND mode='online')))))
);

-- Journal the successful operation in the very same transaction as its audit
-- entry. Never copy request bodies, searches, member details or credentials.
CREATE FUNCTION control.record_workspace_action() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    INSERT INTO control.changes(operator_id,org_id,action,snapshot)
        SELECT a.operator_id,a.org_id,'workspace.action',
               jsonb_build_object('workspace',NEW.action,'site_id',NEW.site_id,
                                  'target_id',NEW.target_id,'audit_id',NEW.id)
        FROM control.workspace_actors a
        WHERE a.org_id=NEW.org_id AND a.id=NEW.actor_id;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION control.record_workspace_action() FROM PUBLIC;
CREATE TRIGGER workspace_action AFTER INSERT ON fp.audit_logs
    FOR EACH ROW
    WHEN (NEW.actor_id::text = current_setting('fp.workspace_actor',true))
    EXECUTE FUNCTION control.record_workspace_action();
