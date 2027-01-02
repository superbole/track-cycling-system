-- Per-meeting branding (#272). Images are stored as BLOBs in this database, which lives in /data,
-- so they are served locally with no internet and are included in backups.
CREATE TABLE MeetingBranding (
  meeting_id TEXT PRIMARY KEY NOT NULL REFERENCES Meeting (id),
  event_name TEXT,
  primary_colour TEXT,
  accent_colour TEXT,
  logo_mime TEXT,
  logo_data BLOB,
  -- One version for the whole branding: colours, logo and sponsors (SPEC.md 6.1).
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE MeetingSponsor (
  id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL REFERENCES Meeting (id),
  name TEXT NOT NULL,
  display_order INTEGER NOT NULL,
  image_mime TEXT NOT NULL,
  image_data BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_meeting_sponsor_meeting ON MeetingSponsor (meeting_id, display_order);
