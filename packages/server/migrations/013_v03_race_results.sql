-- V0.3 race results (SPEC.md 3.2 RaceResult). Computed per rider per race.
-- sort_order keeps the scoring engine's overall order (draws share a place;
-- status rows follow placed riders) so the category split never re-ranks.

CREATE TABLE RaceResult (
  id TEXT PRIMARY KEY NOT NULL,
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES Entry (id),
  sort_order INTEGER NOT NULL,
  overall_place INTEGER,
  category_place INTEGER,
  sub_classification_place INTEGER,
  total_points INTEGER,
  finish_order_final_lap INTEGER,
  winner_time_ms INTEGER,
  record_flag TEXT NOT NULL DEFAULT 'none' CHECK (
    record_flag IN (
      'none',
      'provincial_equalled',
      'provincial_broken',
      'national_equalled',
      'national_broken'
    )
  ),
  record_signed_off INTEGER NOT NULL DEFAULT 0 CHECK (record_signed_off IN (0, 1)),
  status TEXT CHECK (
    status IN ('DNS', 'DNF', 'DSQ', 'WBC', 'REL', 'WD', 'DNQ')
  ),
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (race_id, entry_id)
);

CREATE INDEX idx_race_result_race ON RaceResult (race_id, sort_order);
