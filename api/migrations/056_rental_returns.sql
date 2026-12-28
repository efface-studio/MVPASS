SET LOCAL search_path TO fp, pg_catalog;

-- Keep the original booking quantity and terms intact for receipts, cost and reporting.
-- Settled includes normal, damaged and lost. The latter two stay out of circulation.
ALTER TABLE applications
    ADD COLUMN settled int NOT NULL DEFAULT 0,
    ADD COLUMN damaged int NOT NULL DEFAULT 0,
    ADD COLUMN missing int NOT NULL DEFAULT 0,
    ADD COLUMN linked_settled int NOT NULL DEFAULT 0,
    ADD COLUMN linked_damaged int NOT NULL DEFAULT 0,
    ADD COLUMN linked_missing int NOT NULL DEFAULT 0,
    ADD CHECK (settled BETWEEN 0 AND quantity AND damaged>=0 AND missing>=0 AND damaged+missing<=settled),
    ADD CHECK (linked_settled BETWEEN 0 AND CASE WHEN linked_id IS NULL THEN 0 ELSE
                  coalesce((rental->>'linked_count')::int,1) END
               AND linked_damaged>=0 AND linked_missing>=0 AND linked_damaged+linked_missing<=linked_settled),
    ADD CHECK ((settled=0 AND linked_settled=0) OR (kind='item' AND state IN ('in_use','completed')));
GRANT UPDATE(settled,damaged,missing,linked_settled,linked_damaged,linked_missing)
    ON applications TO facepass_app;
CREATE INDEX open_rental_checks ON applications(org_id,site_id,resource_id,linked_id)
    WHERE (damaged+missing+linked_damaged+linked_missing)>0;

-- One immutable row per affected item and application revision. No contact fields or raw input.
CREATE TABLE rental_movements (
    org_id uuid NOT NULL, site_id uuid NOT NULL, application_id uuid NOT NULL,
    resource_id uuid NOT NULL, revision int NOT NULL CHECK (revision>0),
    operation text NOT NULL CHECK (operation IN ('return','self','restore')),
    normal int NOT NULL CHECK (normal BETWEEN 0 AND 100000),
    damaged int NOT NULL CHECK (damaged BETWEEN 0 AND 100000),
    missing int NOT NULL CHECK (missing BETWEEN 0 AND 100000),
    changed_at bigint NOT NULL,
    ready_at bigint NOT NULL CHECK (ready_at>=changed_at),
    CHECK (normal+damaged+missing>0 AND (operation<>'restore' OR normal=0)),
    PRIMARY KEY(org_id,site_id,application_id,resource_id,revision),
    FOREIGN KEY(org_id,site_id,application_id) REFERENCES applications,
    FOREIGN KEY(org_id,site_id,resource_id) REFERENCES resources
);
ALTER TABLE rental_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE rental_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only ON rental_movements USING (org_id=fp.tenant()) WITH CHECK (org_id=fp.tenant());
CREATE POLICY site_only ON rental_movements AS RESTRICTIVE USING (fp.site() IS NULL OR site_id=fp.site());
CREATE INDEX return_log ON rental_movements(org_id,site_id,changed_at DESC);
CREATE INDEX cooling_items ON rental_movements(org_id,site_id,resource_id,ready_at) WHERE ready_at>changed_at;
GRANT SELECT,INSERT ON rental_movements TO facepass_app;
