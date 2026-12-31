-- V0.3 Scratch / 1500m result entry (SPEC.md 3.2 FinishOrder, 4.3, 4.4, 6.1).
--
-- FinishOrder is saved as a whole list, versioned by Race.finish_order_version.
-- A shared position is a draw; positions use competition ranking (1, 2, 2, 4).
-- WinnerTime holds the manual stopwatch time as integer milliseconds,
-- versioned by Race.winner_time_version. scope is 'overall' or a category id
-- (optional category-winner times in a combined 1500m, for information only).
-- The winner row(s) are derived from FinishOrder when results are read, so a
-- draw for first gives both riders the time without storing it twice. It moves
-- onto RaceResult.winner_time_ms when results are computed.

CREATE TABLE FinishOrder (
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES Entry (id),
  position INTEGER NOT NULL CHECK (position >= 1),
  is_draw INTEGER NOT NULL DEFAULT 0 CHECK (is_draw IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (race_id, entry_id)
);

CREATE INDEX idx_finish_order_race_position ON FinishOrder (race_id, position);

CREATE TABLE WinnerTime (
  race_id TEXT NOT NULL REFERENCES Race (id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  time_ms INTEGER NOT NULL CHECK (time_ms > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (race_id, scope)
);
