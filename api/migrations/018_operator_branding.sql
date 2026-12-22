-- The application role reads the current tenant's public brand only.
-- The console role must also bind the selected org before reading or updating it.
REVOKE INSERT, UPDATE(accent,logo,revision) ON fp.organization_branding FROM facepass_app;
GRANT SELECT, INSERT, UPDATE(accent,logo,revision) ON fp.organization_branding TO facepass_control;
