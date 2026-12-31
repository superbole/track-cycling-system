-- V0.3 Points Race entry (SPEC.md 3.2 SprintResult, LapEvent, FinalLapOrder).
-- The final sprint is never stored: it comes from the first four of FinalLapOrder.
-- Race.final_lap_order_version already exists (006).

CREATE TABLE SprintResult (
  id TEXT PRIMARY KEY NOT NULL,
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  sprint_no INTEGER NOT NULL CHECK (sprint_no >= 1),
  lap_no INTEGER NOT NULL,
  first_entry_id TEXT REFERENCES Entry (id),
  second_entry_id TEXT REFERENCES Entry (id),
  third_entry_id TEXT REFERENCES Entry (id),
  fourth_entry_id TEXT REFERENCES Entry (id),
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (race_id, sprint_no)
);

-- Corrections void, never delete (SPEC.md 3.3 rule 6).
CREATE TABLE LapEvent (
  id TEXT PRIMARY KEY NOT NULL,
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES Entry (id),
  delta INTEGER NOT NULL CHECK (delta IN (-1, 1)),
  lap_no INTEGER,
  recorded_by TEXT NOT NULL,
  voided INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
  voided_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_lap_event_race ON LapEvent (race_id, created_at);

CREATE TABLE FinalLapOrder (
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES Entry (id),
  position INTEGER NOT NULL CHECK (position >= 1),
  PRIMARY KEY (race_id, entry_id),
  UNIQUE (race_id, position)
);
