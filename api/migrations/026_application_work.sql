SET LOCAL search_path TO fp, pg_catalog;

-- Keep historical completed receipts out of the operator dashboard scan.
CREATE INDEX applications_work ON applications(org_id,site_id,kind,state,ends)
WHERE event_id IS NULL AND state IN ('approved','pending','in_use');
