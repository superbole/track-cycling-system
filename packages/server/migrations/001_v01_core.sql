-- V0.1 core tables (SPEC.md 3.2). POPIA: government identity numbers are never stored.

CREATE TABLE Meeting (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  venue TEXT NOT NULL,
  track_length_m REAL NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('national', 'provincial')),
  province TEXT,
  published_at TEXT,
  closed_at TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE Official (
  id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  person_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE OfficialAssignment (
  id TEXT PRIMARY KEY NOT NULL,
  official_id TEXT NOT NULL REFERENCES Official (id),
  role TEXT NOT NULL CHECK (
    role IN (
      'race_secretary',
      'judge',
      'judge_referee',
      'pc',
      'race_director',
      'live_screen'
    )
  ),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE QrToken (
  id TEXT PRIMARY KEY NOT NULL,
  official_id TEXT NOT NULL REFERENCES Official (id),
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT,
  replaced_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE Session (
  id TEXT PRIMARY KEY NOT NULL,
  token_id TEXT REFERENCES QrToken (id),
  device_label TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE TABLE IdempotencyKey (
  session_id TEXT NOT NULL REFERENCES Session (id),
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, key)
);

CREATE TABLE AuditLog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  meeting_id TEXT,
  race_id TEXT,
  actor_token_id TEXT,
  actor_role TEXT NOT NULL,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before TEXT,
  after TEXT,
  reason TEXT
);

CREATE INDEX idx_official_meeting ON Official (meeting_id);
CREATE INDEX idx_official_assignment_official ON OfficialAssignment (official_id);
CREATE INDEX idx_qr_token_official ON QrToken (official_id);
CREATE INDEX idx_qr_token_meeting ON QrToken (meeting_id);
CREATE INDEX idx_session_token ON Session (token_id);
CREATE INDEX idx_audit_log_at ON AuditLog (at);
CREATE INDEX idx_audit_log_meeting ON AuditLog (meeting_id);
