-- A MoveFace installation uses a dedicated signing key. Its role survives
-- password rotation and is carried over on administrative replacement.
ALTER TABLE fp.device_credentials ADD COLUMN moveface boolean NOT NULL DEFAULT false;
