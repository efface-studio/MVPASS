-- Online attendance requires a live lookup and a matching server receipt.
-- Existing local reports keep their historical source and mode.
SET LOCAL search_path TO fp, pg_catalog;
ALTER TABLE visits DROP CONSTRAINT visit_source;
ALTER TABLE visits ADD CONSTRAINT visit_source CHECK (
  (method='operator' AND admin_id IS NOT NULL AND device_id IS NULL AND event_id IS NULL AND mode='online')
  OR (method='face' AND admin_id IS NULL AND device_id IS NOT NULL AND event_id IS NOT NULL)
  OR (method IN ('local_face','local_operator') AND admin_id IS NULL AND device_id IS NOT NULL
      AND event_id IS NOT NULL AND purpose='attendance')
);
