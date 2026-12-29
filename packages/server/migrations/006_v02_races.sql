-- V0.2 programme / races (SPEC.md 3.2 Race, 3.3, 4.7).

CREATE TABLE Race (
  id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  event_no INTEGER NOT NULL,
  day INTEGER,
  discipline TEXT NOT NULL CHECK (discipline IN ('points', 'scratch', '1500m')),
  round TEXT,
  race_group TEXT NOT NULL,
  categories TEXT NOT NULL,
  distance_value REAL NOT NULL,
  distance_unit TEXT NOT NULL CHECK (distance_unit IN ('m', 'km', 'laps')),
  laps INTEGER NOT NULL,
  ridden_distance_m REAL NOT NULL,
  sprint_interval_laps INTEGER,
  start_time TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (
    status IN (
      'scheduled',
      'start_list',
      'racing',
      'provisional',
      'official',
      'cancelled',
      'corrected'
    )
  ),
  cancel_reason TEXT,
  start_list_closed_at TEXT,
  final_lap_order_version INTEGER NOT NULL DEFAULT 0,
  finish_order_version INTEGER NOT NULL DEFAULT 0,
  winner_time_version INTEGER NOT NULL DEFAULT 0,
  results_version INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (meeting_id, event_no)
);

CREATE INDEX idx_race_meeting ON Race (meeting_id);
CREATE INDEX idx_race_meeting_status ON Race (meeting_id, status);
