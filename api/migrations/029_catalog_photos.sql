SET LOCAL search_path TO fp, pg_catalog;

-- Only keys for bundled examples are valid. Never forward a URL to a terminal.
ALTER TABLE resources DROP CONSTRAINT resources_photo_check,
    ADD CONSTRAINT resources_photo_check CHECK (photo IN (
        'seminar-room', 'robot-workshop', 'wireless-mic', 'meeting-room', 'dance-studio',
        'beam-projector', 'speaker', 'open-day', 'video-workshop'));
ALTER TABLE events DROP CONSTRAINT events_photo_check,
    ADD CONSTRAINT events_photo_check CHECK (photo IN (
        'seminar-room', 'robot-workshop', 'wireless-mic', 'meeting-room', 'dance-studio',
        'beam-projector', 'speaker', 'open-day', 'video-workshop'));
