-- Only v1 iPhone trial links, never web members, approved production
-- templates, or the visit ledger. The new client removes its local vault.
DELETE FROM fp.ios_face_links WHERE consent_version=1;
REVOKE INSERT ON fp.ios_face_links FROM facepass_app;
