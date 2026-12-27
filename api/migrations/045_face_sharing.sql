SET LOCAL search_path TO fp, pg_catalog;

-- An old ticket or existing enrollment never gains a wider consent scope.
ALTER TABLE enrollment_tickets ADD COLUMN share_org boolean NOT NULL DEFAULT false;
ALTER TABLE face_templates ADD COLUMN share_org boolean NOT NULL DEFAULT false;
ALTER TABLE access_permissions ADD COLUMN face_blocked boolean NOT NULL DEFAULT false;

-- Changing scope or a participating site's roster must invalidate outstanding
-- leases everywhere without locking another site's workplace row.
CREATE TABLE face_epochs (
    org_id uuid PRIMARY KEY REFERENCES organizations ON DELETE CASCADE,
    generation bigint NOT NULL DEFAULT 1
);
ALTER TABLE face_epochs ENABLE ROW LEVEL SECURITY;
ALTER TABLE face_epochs FORCE ROW LEVEL SECURITY;
CREATE POLICY face_epoch_read ON face_epochs FOR SELECT TO facepass_app USING (org_id=fp.tenant());
GRANT SELECT ON face_epochs TO facepass_app;

CREATE FUNCTION fp.face_epoch_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant_id uuid;
BEGIN
    IF TG_TABLE_NAME = 'organizations' THEN
        IF NEW.operations->'face_sharing' IS NOT DISTINCT FROM OLD.operations->'face_sharing'
           AND NEW.operations->>'face_sharing' IS DISTINCT FROM 'true' THEN RETURN NEW; END IF;
        tenant_id := NEW.id;
    ELSE
        tenant_id := NEW.org_id;
        IF NOT EXISTS(SELECT 1 FROM fp.organizations WHERE id=tenant_id AND operations->>'face_sharing'='true')
          THEN RETURN NEW; END IF;
    END IF;
    INSERT INTO fp.face_epochs(org_id) VALUES(tenant_id)
    ON CONFLICT(org_id) DO UPDATE SET generation=fp.face_epochs.generation+1;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fp.face_epoch_changed() FROM PUBLIC;
CREATE TRIGGER face_org_revision AFTER UPDATE OF operations ON organizations
  FOR EACH ROW EXECUTE FUNCTION fp.face_epoch_changed();
CREATE TRIGGER face_site_revision AFTER UPDATE OF revision ON workplaces
  FOR EACH ROW WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION fp.face_epoch_changed();

-- Independent from the old device-only trial. No photographs or depth maps.
CREATE TABLE trial_face_templates (
    org_id uuid NOT NULL, site_id uuid NOT NULL, user_id uuid NOT NULL,
    device_id uuid NOT NULL, trial_id uuid NOT NULL, ref uuid NOT NULL,
    share_org boolean NOT NULL, profile text NOT NULL,
    nonce bytea NOT NULL CHECK(octet_length(nonce)=12),
    ciphertext bytea NOT NULL CHECK(octet_length(ciphertext)=2576),
    enrolled_at timestamptz NOT NULL DEFAULT now(), expires bigint NOT NULL,
    consent_version integer NOT NULL CHECK(consent_version=2),
    PRIMARY KEY(org_id,user_id), UNIQUE(org_id,ref),
    FOREIGN KEY(org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    FOREIGN KEY(org_id,user_id) REFERENCES web_members(org_id,user_id) ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,device_id,trial_id) REFERENCES ios_face_trials(org_id,site_id,device_id,id) ON DELETE CASCADE
);
ALTER TABLE trial_face_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE trial_face_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY trial_faces ON trial_face_templates TO facepass_app
  USING (org_id=fp.tenant() AND (site_id=fp.site() OR fp.site() IS NULL))
  WITH CHECK (org_id=fp.tenant() AND site_id=fp.site());
GRANT SELECT,INSERT,DELETE ON trial_face_templates TO facepass_app;
