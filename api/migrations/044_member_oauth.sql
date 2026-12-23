SET LOCAL search_path TO fp, pg_catalog;

-- One encrypted application per provider, never copied into an organization.
CREATE TABLE control.oauth_clients (
    provider text PRIMARY KEY CHECK (provider IN ('naver','kakao','google')),
    credentials bytea, enabled boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 0,
    updated_at timestamptz,
    CHECK (NOT enabled OR credentials IS NOT NULL)
);
INSERT INTO control.oauth_clients(provider) VALUES ('naver'),('kakao'),('google');
GRANT SELECT, UPDATE(credentials,enabled,revision,updated_at)
    ON control.oauth_clients TO facepass_control;
CREATE VIEW fp.oauth_available AS
    SELECT provider,revision FROM control.oauth_clients WHERE enabled;
GRANT SELECT ON oauth_available TO facepass_app;

-- Invalidate social sessions on a provider switch, even if it is turned on again.
ALTER TABLE organizations ADD COLUMN oauth_epoch bigint NOT NULL DEFAULT 0;
CREATE FUNCTION advance_oauth_epoch() RETURNS trigger LANGUAGE plpgsql
    SET search_path TO fp, pg_catalog AS $$
BEGIN
    NEW.oauth_epoch := OLD.oauth_epoch + 1;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION advance_oauth_epoch() FROM PUBLIC;
CREATE TRIGGER oauth_policy_change BEFORE UPDATE OF features ON organizations
    FOR EACH ROW WHEN (
        ('oauth_naver'=ANY(OLD.features)) <> ('oauth_naver'=ANY(NEW.features)) OR
        ('oauth_kakao'=ANY(OLD.features)) <> ('oauth_kakao'=ANY(NEW.features)) OR
        ('oauth_google'=ANY(OLD.features)) <> ('oauth_google'=ANY(NEW.features))
    ) EXECUTE FUNCTION advance_oauth_epoch();
ALTER TABLE member_sessions ADD COLUMN oauth_provider text,
    ADD COLUMN oauth_revision bigint, ADD COLUMN oauth_epoch bigint,
    ADD CHECK (num_nonnulls(oauth_provider,oauth_revision,oauth_epoch) IN (0,3));

-- Subject hashes include tenant, issuer and client ID. No access tokens or profiles.
CREATE TABLE member_identities (
    org_id uuid NOT NULL, site_id uuid NOT NULL, account_id uuid NOT NULL,
    provider text NOT NULL CHECK (provider IN ('naver','kakao','google')),
    subject bytea NOT NULL CHECK (octet_length(subject)=32),
    linked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(org_id,provider,subject),
    UNIQUE(org_id,site_id,account_id,provider),
    FOREIGN KEY(org_id,site_id,account_id) REFERENCES web_members ON DELETE CASCADE
);
CREATE TABLE member_oauth_flows (
    org_id uuid NOT NULL, digest bytea NOT NULL CHECK (octet_length(digest)=32),
    provider text NOT NULL CHECK (provider IN ('naver','kakao','google')),
    browser bytea NOT NULL CHECK (octet_length(browser)=32),
    owner_digest bytea CHECK (octet_length(owner_digest)=32),
    org_revision bigint NOT NULL, client_revision bigint NOT NULL,
    expires_at bigint NOT NULL, stage text NOT NULL CHECK (stage IN ('state','handoff','connect')),
    subject bytea CHECK (octet_length(subject)=32),
    CHECK ((stage='state')=(subject IS NULL)),
    PRIMARY KEY (org_id,digest)
);
CREATE INDEX oauth_expiry ON member_oauth_flows(org_id,expires_at);
ALTER TABLE member_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON member_identities USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON member_identities AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
ALTER TABLE member_oauth_flows ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_oauth_flows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON member_oauth_flows USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
GRANT SELECT,INSERT,DELETE ON member_identities,member_oauth_flows TO facepass_app;
