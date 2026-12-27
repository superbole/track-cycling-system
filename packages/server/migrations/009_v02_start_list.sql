-- V0.2 start lists (SPEC.md 3.2 StartListEntry).

CREATE TABLE StartListEntry (
  id TEXT PRIMARY KEY NOT NULL,
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES Entry (id),
  start_position INTEGER NOT NULL,
  start_side TEXT CHECK (start_side IN ('rail', 'blue_band')),
  status TEXT CHECK (
    status IN ('DNS', 'DNF', 'DSQ', 'WBC', 'REL', 'WD', 'DNQ')
  ),
  status_note TEXT,
  rel_to_place INTEGER,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (race_id, entry_id),
  UNIQUE (race_id, start_position)
);

CREATE INDEX idx_start_list_race ON StartListEntry (race_id);
CREATE INDEX idx_start_list_entry ON StartListEntry (entry_id);
