-- A deleted iOS app can lose its pairing file but retain its device-only
-- signing key. Keep the pending wipe verifiable without reserving the key
-- indefinitely in the unique index for active installations.
ALTER TABLE fp.device_credentials
    ADD COLUMN wipe_public_key bytea,
    ADD CONSTRAINT device_wipe_identity_exclusive CHECK (
        wipe_public_key IS NULL OR (
            octet_length(wipe_public_key) = 65 AND public_key IS NULL
            AND trusted_until IS NULL AND pairing_hash IS NULL AND pairing_until IS NULL
            AND NOT moveface
        )
    );
