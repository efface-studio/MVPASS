SET LOCAL search_path TO fp, pg_catalog;

-- A paused resource remains available for existing reservations. Archiving
-- removes it from the current inventory without losing historical links.
ALTER TABLE resources
    ADD COLUMN archived boolean NOT NULL DEFAULT false,
    ADD COLUMN photo text CHECK (photo IN ('seminar-room','robot-workshop','wireless-mic')),
    ADD CHECK (NOT archived OR NOT enabled);
GRANT UPDATE(archived,photo) ON resources TO facepass_app;
