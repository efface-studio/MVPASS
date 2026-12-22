SET LOCAL search_path TO fp, pg_catalog;

-- A nullable resource identifies the site's default. No existing policy is turned on.
ALTER TABLE rental_rules DROP CONSTRAINT rental_rules_pkey,
    ALTER COLUMN resource_id DROP NOT NULL,
    ADD UNIQUE NULLS NOT DISTINCT (org_id,site_id,resource_id);

-- PostgreSQL names multi-column check constraints by ordinal. Identify the
-- previous room-only cutoff from its referenced column instead of that ordinal.
DO $$
DECLARE old_limit name;
BEGIN
    SELECT conname INTO STRICT old_limit FROM pg_constraint
    WHERE conrelid='fp.applications'::regclass AND contype='c'
        AND pg_get_constraintdef(oid) LIKE '%cancel_until%';
    EXECUTE format('ALTER TABLE fp.applications DROP CONSTRAINT %I',old_limit);
END $$;
ALTER TABLE applications
    ADD CONSTRAINT cancel_deadline CHECK(cancel_until IS NULL OR
        (kind IN ('room','item') AND cancel_until<=starts)),
    ADD COLUMN conditions jsonb CHECK(conditions IS NULL OR
        (kind IN ('room','item') AND jsonb_typeof(conditions)='object')),
    ADD COLUMN deadline bigint CHECK(deadline IS NULL OR
        (kind IN ('room','item') AND deadline<=ends)),
    ADD COLUMN changes integer NOT NULL DEFAULT 0 CHECK(changes>=0),
    ADD COLUMN extensions integer NOT NULL DEFAULT 0 CHECK(extensions>=0),
    ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version>0);

GRANT UPDATE(starts,quantity,cancel_until,conditions,deadline,pickup_until,rental,
    changes,extensions,version) ON applications TO facepass_app;

CREATE INDEX member_periods ON applications(org_id,site_id,member_user,starts)
    WHERE member_user IS NOT NULL AND state NOT IN ('declined','canceled');
CREATE INDEX resource_holds ON applications(org_id,site_id,resource_id,starts,ends)
    WHERE state IN ('pending','completed') AND conditions IS NOT NULL;
