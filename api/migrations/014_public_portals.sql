SET LOCAL search_path TO fp, pg_catalog;

-- An existing private invitation must never become a directory listing implicitly.
ALTER TABLE application_portals ADD COLUMN listed boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT public_portal_available CHECK (NOT listed OR enabled);
GRANT UPDATE(listed) ON application_portals TO facepass_app;
