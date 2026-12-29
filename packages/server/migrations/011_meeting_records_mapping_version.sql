-- Per-meeting optimistic lock for record category mapping (SPEC.md 7.2).

ALTER TABLE Meeting ADD COLUMN records_mapping_version INTEGER NOT NULL DEFAULT 0 CHECK (records_mapping_version >= 0);
