-- Single-use, device-bound role slot codes (#208, SPEC.md 5.1).
-- single_use = 1: the first scan claims the code and binds it to the device
-- public key registered at scan time. No personal data is stored at mint time;
-- label is optional free text chosen by the Race Secretary.
ALTER TABLE QrToken ADD COLUMN single_use INTEGER NOT NULL DEFAULT 0 CHECK (single_use IN (0, 1));
ALTER TABLE QrToken ADD COLUMN label TEXT;
ALTER TABLE QrToken ADD COLUMN claimed_at TEXT;
ALTER TABLE QrToken ADD COLUMN device_public_key TEXT;
