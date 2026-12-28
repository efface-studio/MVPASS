SET LOCAL search_path TO fp, pg_catalog;

-- Keep all sealed source fields and the terminal event replay guard intact.
ALTER TABLE visits ADD COLUMN voided boolean NOT NULL DEFAULT false,
                   ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision>=0);
REVOKE INSERT ON visits FROM facepass_app;
GRANT INSERT(org_id,site_id,id,user_id,device_id,admin_id,platform_actor_id,event_id,
             reservation_id,day,moment,purpose,method,mode,seal) ON visits TO facepass_app;
CREATE UNIQUE INDEX active_attendance_once ON visits(org_id,site_id,user_id,day)
    WHERE purpose='attendance' AND NOT voided;
CREATE UNIQUE INDEX active_redemption_once ON visits(org_id,site_id,reservation_id)
    WHERE reservation_id IS NOT NULL AND NOT voided;
DROP INDEX attendance_once, redemption_once;
CREATE VIEW active_visits WITH (security_invoker=true) AS SELECT * FROM visits WHERE NOT voided;
GRANT SELECT ON active_visits TO facepass_app;

CREATE TABLE visit_changes (
    org_id uuid NOT NULL, site_id uuid NOT NULL, visit_id uuid NOT NULL,
    revision integer NOT NULL CHECK(revision>0),
    action text NOT NULL CHECK(action IN ('late','void','restore')),
    actor_id uuid NOT NULL, is_platform boolean NOT NULL,
    reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 80), changed_at bigint NOT NULL,
    seal bytea NOT NULL,
    PRIMARY KEY (org_id,visit_id,revision),
    FOREIGN KEY(org_id,visit_id) REFERENCES visits ON DELETE CASCADE
);
-- No UPDATE grant on visits. Only an appended event can advance the state.
CREATE FUNCTION apply_visit_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
    SET search_path=pg_catalog,fp AS $$
BEGIN
    UPDATE fp.visits SET revision=NEW.revision,voided=(NEW.action='void')
    WHERE org_id=fp.tenant() AND (fp.site() IS NULL OR site_id=fp.site())
      AND (org_id,site_id,id)=(NEW.org_id,NEW.site_id,NEW.visit_id)
      AND revision=NEW.revision-1 AND voided=(NEW.action='restore')
      AND (NEW.action<>'late' OR (revision=0 AND method='operator' AND purpose='attendance'));
    IF NOT FOUND THEN RAISE EXCEPTION 'stale visit' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION apply_visit_change() FROM PUBLIC;
CREATE TRIGGER project_visit AFTER INSERT ON visit_changes FOR EACH ROW EXECUTE FUNCTION apply_visit_change();
CREATE TRIGGER local_visit_changed AFTER UPDATE OF voided ON visits
    FOR EACH ROW WHEN (NEW.purpose='attendance' AND NEW.voided IS DISTINCT FROM OLD.voided)
    EXECUTE FUNCTION flag_local_directory();

GRANT UPDATE(starts,ends) ON reservations TO facepass_app;
CREATE TABLE reservation_moves (
    org_id uuid NOT NULL, site_id uuid NOT NULL, reservation_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, is_platform boolean NOT NULL,
    before_start bigint NOT NULL, before_end bigint NOT NULL,
    starts bigint NOT NULL, ends bigint NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
    reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 80),
    PRIMARY KEY (org_id,site_id,reservation_id,id),
    FOREIGN KEY(org_id,site_id,reservation_id) REFERENCES reservations ON DELETE CASCADE
);

CREATE TABLE help_calls (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL, id uuid NOT NULL,
    requested_at bigint NOT NULL, language text NOT NULL, legacy_accepted boolean NOT NULL DEFAULT false,
    accepted_at bigint, accepted_by uuid, completed_at bigint, completed_by uuid,
    PRIMARY KEY (org_id,id),
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id),
    CHECK ((accepted_at IS NULL)=(accepted_by IS NULL)),
    CHECK ((completed_at IS NULL)=(completed_by IS NULL)),
    CHECK (completed_at IS NULL OR legacy_accepted OR accepted_at IS NOT NULL)
);
CREATE INDEX help_queue ON help_calls(org_id,site_id,requested_at DESC,id);
INSERT INTO help_calls(org_id,site_id,device_id,id,requested_at,language,legacy_accepted)
    SELECT org_id,site_id,id,help_id,help_at,help_language,help_accepted
    FROM devices WHERE help_id IS NOT NULL;
CREATE FUNCTION keep_call() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,fp AS $$
BEGIN
    INSERT INTO fp.help_calls(org_id,site_id,device_id,id,requested_at,language)
    VALUES(NEW.org_id,NEW.site_id,NEW.id,NEW.help_id,NEW.help_at,NEW.help_language);
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION keep_call() FROM PUBLIC;
CREATE TRIGGER log_call AFTER UPDATE OF help_id ON devices FOR EACH ROW
    WHEN (NEW.help_id IS NOT NULL AND NEW.help_id IS DISTINCT FROM OLD.help_id)
    EXECUTE FUNCTION keep_call();
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['visit_changes','reservation_moves','help_calls'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('CREATE POLICY tenant_only ON %I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',t);
        EXECUTE format('CREATE POLICY site_only ON %I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site())',t);
    END LOOP;
END $$;
GRANT SELECT,INSERT ON visit_changes,reservation_moves,help_calls TO facepass_app;
GRANT UPDATE(accepted_at,accepted_by,completed_at,completed_by) ON help_calls TO facepass_app;
