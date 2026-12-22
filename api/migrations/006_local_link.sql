-- Association with a service membership managed by the office is reversible.
-- Keep retired device mappings to reject delayed, replayed enrollment events.
SET LOCAL search_path TO fp, pg_catalog;
ALTER TABLE local_members
    ADD COLUMN created_here boolean NOT NULL DEFAULT true,
    DROP CONSTRAINT local_members_org_id_site_id_user_id_key;
CREATE UNIQUE INDEX local_one_current ON local_members(org_id,site_id,user_id) WHERE NOT retired;

-- A new code invalidates the former one. Each pending local ticket has a
-- bounded guess budget, shared by all requests to its designated terminal.
ALTER TABLE enrollment_tickets
    ADD COLUMN local_attempts smallint NOT NULL DEFAULT 0 CHECK (local_attempts BETWEEN 0 AND 5);
CREATE INDEX tickets_for_device ON enrollment_tickets(org_id,site_id,device_id);
