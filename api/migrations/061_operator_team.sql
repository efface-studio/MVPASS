-- Restrict staff administration to an explicit manager. Existing operators retain
-- their service permissions. Only the oldest active account bootstraps this role.
ALTER TABLE control.operators
    ADD COLUMN account_manager boolean NOT NULL DEFAULT false,
    ADD COLUMN awaiting_activation boolean NOT NULL DEFAULT false,
    ADD COLUMN revision bigint NOT NULL DEFAULT 1,
    ADD COLUMN reviewed_at timestamptz,
    ADD COLUMN review_due date,
    ADD CONSTRAINT manager_is_active_account CHECK (NOT (account_manager AND awaiting_activation));

UPDATE control.operators SET account_manager=true WHERE id=(
    SELECT o.id FROM control.operators o LEFT JOIN control.changes c
        ON c.operator_id=o.id AND c.action='operator.created'
    WHERE o.enabled ORDER BY c.id NULLS LAST,o.id LIMIT 1
);
GRANT INSERT(login,password_hash,awaiting_activation),
    UPDATE(enabled,account_manager,reviewed_at,review_due,revision) ON control.operators TO facepass_control;

-- Never give web staff write access to maintenance recovery codes. A web
-- handoff requires two distinct, active accounts and expires after 15 minutes.
CREATE TABLE control.team_handoffs (
    target uuid PRIMARY KEY REFERENCES control.operators ON DELETE CASCADE,
    issuer uuid NOT NULL REFERENCES control.operators,
    digest bytea NOT NULL CHECK(octet_length(digest)=32),
    expires_at timestamptz NOT NULL,
    CHECK(target<>issuer)
);
GRANT INSERT,DELETE ON control.team_handoffs TO facepass_control;
GRANT SELECT(target,issuer,expires_at) ON control.team_handoffs TO facepass_control;

CREATE FUNCTION control.use_team_handoff(person uuid, proof bytea)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    WITH used AS (
        DELETE FROM control.team_handoffs h
        USING control.operators u,control.operators i
        WHERE h.target=person AND u.id=h.target AND u.enabled AND NOT u.account_manager
          AND h.issuer=i.id AND i.account_manager AND i.enabled
          AND h.digest=proof AND h.expires_at>clock_timestamp() RETURNING h.target
    ) SELECT EXISTS(SELECT FROM used);
$$;
REVOKE ALL ON FUNCTION control.use_team_handoff(uuid,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.use_team_handoff(uuid,bytea) TO facepass_control;

CREATE FUNCTION control.retire_team_access()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    IF OLD.password_hash IS DISTINCT FROM NEW.password_hash THEN
        NEW.awaiting_activation := false;
    END IF;
    IF (OLD.password_hash,OLD.enabled,OLD.account_manager)
        IS DISTINCT FROM (NEW.password_hash,NEW.enabled,NEW.account_manager) THEN
        DELETE FROM control.team_handoffs WHERE target=OLD.id OR issuer=OLD.id;
        DELETE FROM control.sessions WHERE operator_id=OLD.id;
        NEW.revision := OLD.revision+1;
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION control.retire_team_access() FROM PUBLIC;
CREATE TRIGGER retire_team_access BEFORE UPDATE OF password_hash,enabled,account_manager
    ON control.operators FOR EACH ROW EXECUTE FUNCTION control.retire_team_access();

CREATE INDEX operator_activity_lookup ON control.changes(operator_id,created_at DESC) WHERE action='login';
CREATE INDEX active_operator_sessions ON control.sessions(operator_id,expires_at);
