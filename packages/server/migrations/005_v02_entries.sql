-- V0.2 categories, riders and entries (SPEC.md 3.1, 3.2).
-- POPIA: government identity numbers are never stored. CSA ID is optional and private.

CREATE TABLE Category (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('M', 'W', 'X')),
  age_band TEXT,
  parent_category_id TEXT REFERENCES Category (id),
  is_sub_classification INTEGER NOT NULL DEFAULT 0 CHECK (is_sub_classification IN (0, 1)),
  record_category TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE Rider (
  id TEXT PRIMARY KEY NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('M', 'W', 'X')),
  csa_id TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_rider_csa_id ON Rider (csa_id) WHERE csa_id IS NOT NULL;

CREATE TABLE Entry (
  id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  rider_id TEXT NOT NULL REFERENCES Rider (id),
  race_number TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES Category (id),
  province_or_club TEXT NOT NULL,
  events TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (meeting_id, race_number),
  UNIQUE (meeting_id, rider_id)
);

CREATE INDEX idx_entry_meeting ON Entry (meeting_id);
CREATE INDEX idx_entry_rider ON Entry (rider_id);
CREATE INDEX idx_entry_category ON Entry (category_id);
CREATE INDEX idx_category_parent ON Category (parent_category_id);

-- Canonical seed categories. U23 rows point at Elite via parent_category_id.
-- Seed timestamps use a fixed epoch (not deployment date).
INSERT INTO Category (
  id, name, gender, age_band, parent_category_id, is_sub_classification, record_category,
  created_at, updated_at
) VALUES
  ('elite-men', 'Elite Men', 'M', 'Elite', NULL, 0, 'Elite', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('elite-women', 'Elite Women', 'W', 'Elite', NULL, 0, 'Elite', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u23-men', 'U23 Men', 'M', 'U23', 'elite-men', 1, 'Elite', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u23-women', 'U23 Women', 'W', 'U23', 'elite-women', 1, 'Elite', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('junior-men', 'Junior Men', 'M', 'Junior', NULL, 0, 'Junior', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('junior-women', 'Junior Women', 'W', 'Junior', NULL, 0, 'Junior', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u17-boys', 'U17 Boys', 'M', 'U17', NULL, 0, 'U17', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u17-girls', 'U17 Girls', 'W', 'U17', NULL, 0, 'U17', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u15-boys', 'U15 Boys', 'M', 'U15', NULL, 0, 'U15', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u15-girls', 'U15 Girls', 'W', 'U15', NULL, 0, 'U15', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u13-boys', 'U13 Boys', 'M', 'U13', NULL, 0, 'U13', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('u13-girls', 'U13 Girls', 'W', 'U13', NULL, 0, 'U13', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('masters-men-45-49', 'Masters Men 45-49', 'M', '45-49', NULL, 0, '45-49', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01')),
  ('masters-women-open', 'Masters Women Open', 'W', 'Open Masters', NULL, 0, 'Open Masters', strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'), strftime('%Y-%m-%dT%H:%M:%S.000Z', '1970-01-01'));
