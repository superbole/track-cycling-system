-- V0.2 national / provincial records and per-meeting category mapping (SPEC.md 3.2, 7.2).

CREATE TABLE Record (
  id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  scope TEXT NOT NULL CHECK (scope IN ('national', 'provincial')),
  province TEXT,
  gender TEXT NOT NULL CHECK (gender IN ('M', 'W')),
  record_category TEXT NOT NULL,
  discipline TEXT NOT NULL DEFAULT '1500m' CHECK (discipline = '1500m'),
  time_ms INTEGER NOT NULL,
  holder_name TEXT,
  location TEXT,
  date_set TEXT,
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  source_file TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_record_meeting ON Record (meeting_id);
CREATE UNIQUE INDEX idx_record_meeting_key ON Record (
  meeting_id,
  scope,
  COALESCE(province, ''),
  gender,
  record_category,
  discipline
);

CREATE TABLE MeetingCategoryRecordMapping (
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  category_id TEXT NOT NULL REFERENCES Category (id),
  record_category TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (meeting_id, category_id)
);