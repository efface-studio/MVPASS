SET LOCAL search_path TO fp, pg_catalog;

-- There is deliberately no web/API grant to issue an exception. An owner has
-- to provision a short-lived pilot for a specific paired signing key and app.
CREATE TABLE ios_face_trials (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    key_hash bytea NOT NULL CHECK(octet_length(key_hash)=32),
    version text NOT NULL CHECK(length(version) BETWEEN 1 AND 64),
    starts bigint NOT NULL,
    expires bigint NOT NULL CHECK (expires > starts AND expires <= starts+30*86400),
    PRIMARY KEY(org_id,site_id,device_id),
    UNIQUE(org_id,site_id,device_id,id),
    FOREIGN KEY(org_id,site_id,device_id) REFERENCES devices(org_id,site_id,id) ON DELETE CASCADE
);
ALTER TABLE ios_face_trials ENABLE ROW LEVEL SECURITY;
ALTER TABLE ios_face_trials FORCE ROW LEVEL SECURITY;
CREATE POLICY ios_trial_read ON ios_face_trials FOR SELECT TO facepass_app
    USING (org_id=fp.tenant() AND site_id=fp.site());
GRANT SELECT ON ios_face_trials TO facepass_app;

-- Only a random local reference, enrollment receipt and active membership
-- relation. No camera data, template, similarity score or biometric digest.
CREATE TABLE ios_face_links (
    org_id uuid NOT NULL,
    site_id uuid NOT NULL,
    device_id uuid NOT NULL,
    trial_id uuid NOT NULL,
    local_id uuid NOT NULL,
    user_id uuid NOT NULL,
    enrolled_at bigint NOT NULL,
    consent_version integer NOT NULL CHECK(consent_version=1),
    PRIMARY KEY(org_id,site_id,device_id,local_id),
    UNIQUE(org_id,site_id,device_id,user_id),
    FOREIGN KEY(org_id,site_id,device_id,trial_id) REFERENCES ios_face_trials(org_id,site_id,device_id,id) ON DELETE CASCADE,
    FOREIGN KEY(org_id,site_id,user_id) REFERENCES access_permissions ON DELETE CASCADE,
    FOREIGN KEY(org_id,user_id) REFERENCES web_members(org_id,user_id) ON DELETE CASCADE
);
ALTER TABLE ios_face_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE ios_face_links FORCE ROW LEVEL SECURITY;
CREATE POLICY ios_trial_link ON ios_face_links TO facepass_app
    USING (org_id=fp.tenant() AND site_id=fp.site()) WITH CHECK (org_id=fp.tenant() AND site_id=fp.site());
GRANT SELECT,INSERT,DELETE ON ios_face_links TO facepass_app;

-- A ticket for consent must never work as an application/booking ticket.
ALTER TABLE terminal_members ADD COLUMN face_only boolean NOT NULL DEFAULT false;
