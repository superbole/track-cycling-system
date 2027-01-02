import { randomUUID } from "node:crypto";
import {
  pickTextColour,
  type BrandingImageType,
  type BrandingResponse,
  type SetupBundleBranding,
  type UpdateBrandingInput,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";

type BrandingRow = {
  event_name: string | null;
  primary_colour: string | null;
  accent_colour: string | null;
  has_logo: number;
  version: number;
};

/** The version changes the address, so a replaced logo is never shown from a browser cache. */
const imageUrl = (meetingId: string, imageId: string, version: number) =>
  `/api/v1/meetings/${meetingId}/branding/images/${imageId}?v=${version}`;

export function getBranding(db: SqliteDatabase, meetingId: string): BrandingResponse {
  const row = db
    .prepare(
      `SELECT event_name, primary_colour, accent_colour, logo_data IS NOT NULL AS has_logo,
              version
       FROM MeetingBranding WHERE meeting_id = ?`,
    )
    .get(meetingId) as BrandingRow | undefined;
  const sponsors = db
    .prepare(
      `SELECT id, name, display_order FROM MeetingSponsor
       WHERE meeting_id = ? ORDER BY display_order, created_at, id`,
    )
    .all(meetingId) as Array<{ id: string; name: string; display_order: number }>;
  return {
    meetingId,
    version: row?.version ?? 0,
    eventName: row?.event_name ?? null,
    logoUrl: row?.has_logo ? imageUrl(meetingId, "logo", row.version) : null,
    primaryColour: row?.primary_colour ?? null,
    accentColour: row?.accent_colour ?? null,
    primaryTextColour: row?.primary_colour ? pickTextColour(row.primary_colour) : null,
    accentTextColour: row?.accent_colour ? pickTextColour(row.accent_colour) : null,
    sponsors: sponsors.map((s) => ({
      id: s.id,
      name: s.name,
      displayOrder: s.display_order,
      imageUrl: imageUrl(meetingId, s.id, row?.version ?? 0),
    })),
  };
}

/**
 * Raise the branding version, creating the row on the first write. Returns false when another
 * official changed it first. Every branding write calls this inside its transaction.
 */
export function bumpBranding(
  db: SqliteDatabase,
  meetingId: string,
  expectedVersion: number,
): boolean {
  const now = utcNowIso();
  db.prepare(`INSERT OR IGNORE INTO MeetingBranding (meeting_id, updated_at) VALUES (?, ?)`).run(
    meetingId,
    now,
  );
  return (
    db
      .prepare(
        `UPDATE MeetingBranding SET version = version + 1, updated_at = ?
         WHERE meeting_id = ? AND version = ?`,
      )
      .run(now, meetingId, expectedVersion).changes > 0
  );
}

/** Caller has already passed contrast validation. */
export function saveBranding(db: SqliteDatabase, meetingId: string, input: UpdateBrandingInput) {
  db.prepare(
    `UPDATE MeetingBranding SET event_name = ?, primary_colour = ?, accent_colour = ?
     WHERE meeting_id = ?`,
  ).run(input.eventName, input.primaryColour, input.accentColour, meetingId);
}

export function setLogo(
  db: SqliteDatabase,
  meetingId: string,
  logo: { mime: BrandingImageType; data: Buffer } | null,
): void {
  db.prepare(`UPDATE MeetingBranding SET logo_mime = ?, logo_data = ? WHERE meeting_id = ?`).run(
    logo?.mime ?? null,
    logo?.data ?? null,
    meetingId,
  );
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

/**
 * Rename a sponsor and/or move it to a place in the order (0 first; past the end means last).
 * The whole order is renumbered, so one write is enough for a move.
 */
export function updateSponsor(
  db: SqliteDatabase,
  meetingId: string,
  sponsorId: string,
  patch: { name?: string | undefined; displayOrder?: number | undefined },
): boolean {
  const ids = getBranding(db, meetingId).sponsors.map((s) => s.id);
  if (!ids.includes(sponsorId)) return false;
  if (patch.name !== undefined) {
    db.prepare(`UPDATE MeetingSponsor SET name = ? WHERE id = ?`).run(patch.name, sponsorId);
  }
  if (patch.displayOrder !== undefined) {
    const order = ids.filter((id) => id !== sponsorId);
    order.splice(patch.displayOrder, 0, sponsorId);
    const place = db.prepare(`UPDATE MeetingSponsor SET display_order = ? WHERE id = ?`);
    order.forEach((id, index) => place.run(index, id));
  }
  return true;
}

export function deleteSponsor(db: SqliteDatabase, meetingId: string, sponsorId: string): boolean {
  return (
    db
      .prepare(`DELETE FROM MeetingSponsor WHERE id = ? AND meeting_id = ?`)
      .run(sponsorId, meetingId).changes > 0
  );
}

/** Branding as the setup bundle carries it (SPEC.md 2.6); null when none was ever saved. */
export function exportBranding(db: SqliteDatabase, meetingId: string): SetupBundleBranding | null {
  const branding = getBranding(db, meetingId);
  if (branding.version === 0) {
    return null;
  }
  const image = (id: string) => {
    const found = readImage(db, meetingId, id);
    return (
      found && { mime: found.mime as BrandingImageType, dataBase64: found.data.toString("base64") }
    );
  };
  return {
    event_name: branding.eventName,
    primary_colour: branding.primaryColour,
    accent_colour: branding.accentColour,
    logo: image("logo"),
    sponsors: branding.sponsors.map((s) => ({ id: s.id, name: s.name, image: image(s.id)! })),
  };
}

/** Replace all branding with the bundle's. The caller has validated it and holds the transaction. */
export function replaceBranding(
  db: SqliteDatabase,
  meetingId: string,
  branding: SetupBundleBranding,
): void {
  bumpBranding(db, meetingId, getBranding(db, meetingId).version);
  saveBranding(db, meetingId, {
    eventName: branding.event_name,
    primaryColour: branding.primary_colour,
    accentColour: branding.accent_colour,
  });
  const decode = (image: NonNullable<SetupBundleBranding["logo"]>) => ({
    mime: image.mime,
    data: Buffer.from(image.dataBase64, "base64"),
  });
  setLogo(db, meetingId, branding.logo && decode(branding.logo));
  db.prepare(`DELETE FROM MeetingSponsor WHERE meeting_id = ?`).run(meetingId);
  const insert = db.prepare(
    `INSERT INTO MeetingSponsor (id, meeting_id, name, display_order, image_mime, image_data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  branding.sponsors.forEach((sponsor, index) => {
    const image = decode(sponsor.image);
    insert.run(sponsor.id, meetingId, sponsor.name, index, image.mime, image.data, utcNowIso());
  });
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
