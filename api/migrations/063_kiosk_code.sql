-- Keep the kiosk namespace independent of subsequent public host changes.
ALTER TABLE fp.organizations ADD COLUMN kiosk_code text;

CREATE FUNCTION fp.initial_kiosk_code(label text, tenant_id uuid) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE WHEN label ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
                  AND label NOT LIKE 'xn--%' AND label NOT IN ('admin','www','api','devices','mail')
                THEN label ELSE 'org' || left(tenant_id::text, 8) END
$$;

UPDATE fp.organizations o SET kiosk_code = fp.initial_kiosk_code(
    CASE WHEN o.slug LIKE 'xn--%' THEN (
        SELECT a.slug FROM control.addresses a
        WHERE a.org_id=o.id AND a.slug NOT LIKE 'xn--%'
        ORDER BY length(a.slug), a.slug LIMIT 1
    ) ELSE o.slug END, o.id);

ALTER TABLE fp.organizations
    ALTER COLUMN kiosk_code SET NOT NULL,
    ADD CONSTRAINT kiosk_code_unique UNIQUE (kiosk_code),
    ADD CONSTRAINT kiosk_code_format CHECK (kiosk_code=fp.initial_kiosk_code(kiosk_code,id));

CREATE FUNCTION fp.assign_kiosk_code() RETURNS trigger LANGUAGE plpgsql
    SET search_path=pg_catalog AS $$
BEGIN
    NEW.kiosk_code := fp.initial_kiosk_code(NEW.slug,NEW.id);
    RETURN NEW;
END $$;
CREATE TRIGGER kiosk_code_on_create BEFORE INSERT ON fp.organizations
    FOR EACH ROW EXECUTE FUNCTION fp.assign_kiosk_code();

CREATE FUNCTION fp.resolve_kiosk(code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path=pg_catalog,fp AS $$ SELECT id FROM fp.organizations WHERE kiosk_code=code $$;
REVOKE EXECUTE ON FUNCTION fp.resolve_kiosk(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fp.resolve_kiosk(text) TO facepass_app;
