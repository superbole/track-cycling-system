import { randomUUID } from "node:crypto";
import {
  checkBrandContrast,
  type BrandingImageType,
  type BrandingResponse,
  type UpdateBrandingInput,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";

type BrandingRow = {
  event_name: string | null;
  primary_colour: string | null;
  accent_colour: string | null;
  has_logo: number;
};

const imageUrl = (meetingId: string, imageId: string) =>
  `/api/v1/meetings/${meetingId}/branding/images/${imageId}`;

export function getBranding(db: SqliteDatabase, meetingId: string): BrandingResponse {
  const row = db
    .prepare(
      `SELECT event_name, primary_colour, accent_colour, logo_data IS NOT NULL AS has_logo
       FROM MeetingBranding WHERE meeting_id = ?`,
    )
    .get(meetingId) as BrandingRow | undefined;
  const sponsors = db
    .prepare(
      `SELECT id, name, display_order FROM MeetingSponsor
       WHERE meeting_id = ? ORDER BY display_order, created_at, id`,
    )
    .all(meetingId) as Array<{ id: string; name: string; display_order: number }>;
  const contrast =
    row?.primary_colour && row.accent_colour
      ? checkBrandContrast(row.primary_colour, row.accent_colour)
      : null;
  return {
    meetingId,
    eventName: row?.event_name ?? null,
    logoUrl: row?.has_logo ? imageUrl(meetingId, "logo") : null,
    primaryColour: row?.primary_colour ?? null,
    accentColour: row?.accent_colour ?? null,
    primaryTextColour: contrast?.ok ? contrast.primaryText : null,
    accentTextColour: contrast?.ok ? contrast.accentText : null,
    sponsors: sponsors.map((s) => ({
      id: s.id,
      name: s.name,
      displayOrder: s.display_order,
      imageUrl: imageUrl(meetingId, s.id),
    })),
  };
}

function ensureRow(db: SqliteDatabase, meetingId: string): void {
  db.prepare(`INSERT OR IGNORE INTO MeetingBranding (meeting_id, updated_at) VALUES (?, ?)`).run(
    meetingId,
    utcNowIso(),
  );
}

/** Caller has already passed contrast validation. */
export function saveBranding(db: SqliteDatabase, meetingId: string, input: UpdateBrandingInput) {
  ensureRow(db, meetingId);
  db.prepare(
    `UPDATE MeetingBranding SET event_name = ?, primary_colour = ?, accent_colour = ?, updated_at = ?
     WHERE meeting_id = ?`,
  ).run(input.eventName, input.primaryColour, input.accentColour, utcNowIso(), meetingId);
}

export function setLogo(
  db: SqliteDatabase,
  meetingId: string,
  logo: { mime: BrandingImageType; data: Buffer } | null,
): void {
  ensureRow(db, meetingId);
  db.prepare(
    `UPDATE MeetingBranding SET logo_mime = ?, logo_data = ?, updated_at = ? WHERE meeting_id = ?`,
  ).run(logo?.mime ?? null, logo?.data ?? null, utcNowIso(), meetingId);
}

export function countSponsors(db: SqliteDatabase, meetingId: string): number {
  return (
    db.prepare(`SELECT COUNT(*) AS n FROM MeetingSponsor WHERE meeting_id = ?`).get(meetingId) as {
      n: number;
    }
  ).n;
}

export function addSponsor(
  db: SqliteDatabase,
  meetingId: string,
  name: string,
  image: { mime: BrandingImageType; data: Buffer },
): string {
  const id = randomUUID();
  const next = (
    db
      .prepare(
        `SELECT COALESCE(MAX(display_order) + 1, 0) AS n FROM MeetingSponsor WHERE meeting_id = ?`,
      )
      .get(meetingId) as { n: number }
  ).n;
  db.prepare(
    `INSERT INTO MeetingSponsor (id, meeting_id, name, display_order, image_mime, image_data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, meetingId, name, next, image.mime, image.data, utcNowIso());
  return id;
}

export function updateSponsor(
  db: SqliteDatabase,
  meetingId: string,
  sponsorId: string,
  patch: { name?: string | undefined; displayOrder?: number | undefined },
): boolean {
  const res = db
    .prepare(
      `UPDATE MeetingSponsor SET name = COALESCE(?, name), display_order = COALESCE(?, display_order)
       WHERE id = ? AND meeting_id = ?`,
    )
    .run(patch.name ?? null, patch.displayOrder ?? null, sponsorId, meetingId);
  return res.changes > 0;
}

export function deleteSponsor(db: SqliteDatabase, meetingId: string, sponsorId: string): boolean {
  return (
    db
      .prepare(`DELETE FROM MeetingSponsor WHERE id = ? AND meeting_id = ?`)
      .run(sponsorId, meetingId).changes > 0
  );
}

export function readImage(
  db: SqliteDatabase,
  meetingId: string,
  imageId: string,
): { mime: string; data: Buffer } | null {
  if (imageId === "logo") {
    const row = db
      .prepare(
        `SELECT logo_mime AS mime, logo_data AS data FROM MeetingBranding WHERE meeting_id = ?`,
      )
      .get(meetingId) as { mime: string | null; data: Buffer | null } | undefined;
    return row?.mime && row.data ? { mime: row.mime, data: row.data } : null;
  }
  const row = db
    .prepare(
      `SELECT image_mime AS mime, image_data AS data FROM MeetingSponsor WHERE id = ? AND meeting_id = ?`,
    )
    .get(imageId, meetingId) as { mime: string; data: Buffer } | undefined;
  return row ?? null;
}
