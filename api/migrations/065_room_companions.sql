SET LOCAL search_path TO fp,pg_catalog;

-- A member can share a one-use authorization for a particular room. A second
-- issuance, session revocation, membership withdrawal or expiry retires it.
CREATE TABLE room_invitations (
    org_id uuid NOT NULL, site_id uuid NOT NULL, resource_id uuid NOT NULL,
    account_id uuid NOT NULL, session_digest bytea NOT NULL,
    proof bytea NOT NULL CHECK (octet_length(proof)=32),
    role text NOT NULL CHECK(role IN ('adult','youth','leader')),
    notice text NOT NULL, issued_at bigint NOT NULL, expires_at bigint NOT NULL CHECK(expires_at>issued_at),
    PRIMARY KEY(org_id,site_id,resource_id,account_id),
    UNIQUE(org_id,site_id,resource_id,proof),
    FOREIGN KEY(org_id,site_id,resource_id) REFERENCES resources ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,account_id,session_digest) REFERENCES member_sessions(org_id,site_id,account_id,digest) ON DELETE CASCADE
);
CREATE INDEX room_invitations_limit ON room_invitations(org_id,expires_at);

-- Only verified members need an index to enforce the same booking limits
-- when they take turns being the applicant. Guest details stay in contact_box.
CREATE TABLE room_members (
    org_id uuid NOT NULL, site_id uuid NOT NULL, application_id uuid NOT NULL, user_id uuid NOT NULL,
    charge_quota boolean NOT NULL, joined_at bigint NOT NULL, notice text NOT NULL,
    PRIMARY KEY(org_id,site_id,application_id,user_id),
    FOREIGN KEY(org_id,site_id,application_id) REFERENCES applications ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE
);
CREATE INDEX room_members_by_user ON room_members(org_id,site_id,user_id,application_id);

-- Kiosk pages carry an opaque handle, never a name, authorization or phone.
CREATE TABLE room_party_drafts (
    org_id uuid NOT NULL, site_id uuid NOT NULL, device_id uuid NOT NULL,
    ref uuid NOT NULL, version integer NOT NULL DEFAULT 1 CHECK(version>0),
    sealed text NOT NULL, expires_at bigint NOT NULL,
    PRIMARY KEY(org_id,site_id,device_id),
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id) ON DELETE CASCADE
);
CREATE INDEX room_drafts_limit ON room_party_drafts(org_id,expires_at);

DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['room_invitations','room_members','room_party_drafts'] LOOP
    EXECUTE format('ALTER TABLE fp.%I ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('ALTER TABLE fp.%I FORCE ROW LEVEL SECURITY',rel);
    EXECUTE format('CREATE POLICY tenant_only ON fp.%I USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant())',rel);
    EXECUTE format('CREATE POLICY site_only ON fp.%I AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site()) WITH CHECK (fp.site() IS NULL OR site_id=fp.site())',rel);
    EXECUTE format('GRANT SELECT,INSERT,DELETE ON fp.%I TO facepass_app',rel);
  END LOOP;
END $$;
GRANT UPDATE(session_digest,proof,role,notice,issued_at,expires_at) ON room_invitations TO facepass_app;
GRANT UPDATE(ref,version,sealed,expires_at) ON room_party_drafts TO facepass_app;

CREATE FUNCTION forget_room_members() RETURNS trigger LANGUAGE plpgsql
    SET search_path=fp,pg_catalog AS $$
BEGIN
    DELETE FROM room_members
    WHERE (org_id,site_id,application_id)=(NEW.org_id,NEW.site_id,NEW.id);
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION forget_room_members() FROM PUBLIC;
CREATE TRIGGER erase_room_members AFTER UPDATE OF contact_box ON applications
    FOR EACH ROW WHEN (NEW.contact_box IS NULL AND OLD.contact_box IS NOT NULL AND OLD.kind='room')
    EXECUTE FUNCTION forget_room_members();
