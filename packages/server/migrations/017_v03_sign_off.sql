-- V0.3 sign-off (SPEC.md 3.2 SignOff, 4.7). One row per sign-off; a race signed off,
-- reopened and signed off again keeps every earlier row for the history.

CREATE TABLE SignOff (
  id TEXT PRIMARY KEY NOT NULL,
  race_id TEXT NOT NULL REFERENCES Race (id),
  signed_off_by_role TEXT NOT NULL,
  signed_off_by_name TEXT NOT NULL,
  signed_off_at TEXT NOT NULL,
  results_version INTEGER NOT NULL,
  record_flags_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (record_flags_confirmed IN (0, 1))
);

CREATE INDEX idx_sign_off_race ON SignOff (race_id, signed_off_at);
