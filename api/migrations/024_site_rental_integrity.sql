SET LOCAL search_path TO fp, pg_catalog;

-- A site default has no resource_id, so the composite resource FK alone cannot protect it.
ALTER TABLE rental_rules ADD FOREIGN KEY (org_id,site_id) REFERENCES workplaces;
