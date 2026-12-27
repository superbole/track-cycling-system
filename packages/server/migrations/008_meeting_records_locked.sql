-- PC records sign-off is per meeting (SPEC.md 7.2). Freezes mapping and blocks new imports after lock.

ALTER TABLE Meeting ADD COLUMN records_locked_at TEXT;