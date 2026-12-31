import type { OfficialListItem } from "@tcs/shared";
import type { AuditActor } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import {
  ensureLiveScreenOfficial,
  isLiveScreenOfficial,
  type OfficialRow,
} from "../auth/meetings.js";
import { loadOfficialRoles } from "../rbac/load-roles.js";

type TokenRow = {
  id: string;
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
  single_use: number;
  label: string | null;
  claimed_at: string | null;
};

function readLatestToken(db: SqliteDatabase, officialId: string): TokenRow | undefined {
  return db
    .prepare(
      `SELECT id, issued_at, expires_at, revoked_at, single_use, label, claimed_at
       FROM QrToken
       WHERE official_id = ?
       ORDER BY issued_at DESC
       LIMIT 1`,
    )
    .get(officialId) as TokenRow | undefined;
}

function sessionStatsForToken(
  db: SqliteDatabase,
  tokenId: string,
): { activeSessionCount: number; lastSeenAt: string | null } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS active_count,
              MAX(last_seen_at) AS last_seen
       FROM Session
       WHERE token_id = ? AND ended_at IS NULL`,
    )
    .get(tokenId) as { active_count: number; last_seen: string | null };
  return {
    activeSessionCount: row.active_count ?? 0,
    lastSeenAt: row.last_seen ?? null,
  };
}

function tokenSummary(db: SqliteDatabase, officialId: string): OfficialListItem["token"] {
  const token = readLatestToken(db, officialId);
  if (!token) {
    return null;
  }
  const stats = sessionStatsForToken(db, token.id);
  return {
    tokenId: token.id,
    issuedAt: token.issued_at,
    expiresAt: token.expires_at,
    revokedAt: token.revoked_at,
    activeSessionCount: stats.activeSessionCount,
    lastSeenAt: stats.lastSeenAt,
    singleUse: token.single_use === 1,
    label: token.label,
    claimedAt: token.claimed_at,
  };
}

function officialToListItem(db: SqliteDatabase, row: OfficialRow): OfficialListItem {
  const roles = row.roles.length > 0 ? row.roles : loadOfficialRoles(db, row.id);
  const live = row.personName === null && roles.length === 1 && roles[0] === "live_screen";
  return {
    id: row.id,
    meetingId: row.meetingId,
    personName: row.personName,
    roles,
    token: tokenSummary(db, row.id),
    isLiveScreen: live || isLiveScreenOfficial(db, row.id),
  };
}

export function listMeetingOfficials(
  db: SqliteDatabase,
  meetingId: string,
  options: { ensureLiveScreen?: boolean; actor?: AuditActor } = {},
): OfficialListItem[] {
  if (options.ensureLiveScreen) {
    ensureLiveScreenOfficial(db, meetingId, {
      actor: options.actor ?? { role: "system_admin" },
      audit: true,
    });
  }

  const rows = db
    .prepare(
      `SELECT id, meeting_id AS meetingId, person_name AS personName
       FROM Official
       WHERE meeting_id = ?
       ORDER BY created_at ASC`,
    )
    .all(meetingId) as { id: string; meetingId: string; personName: string | null }[];

  return rows.map((row) =>
    officialToListItem(db, {
      ...row,
      roles: loadOfficialRoles(db, row.id),
    }),
  );
}

export function loadOfficialRow(db: SqliteDatabase, officialId: string): OfficialRow | undefined {
  const row = db
    .prepare(
      `SELECT id, meeting_id AS meetingId, person_name AS personName FROM Official WHERE id = ?`,
    )
    .get(officialId) as { id: string; meetingId: string; personName: string | null } | undefined;
  if (!row) {
    return undefined;
  }
  return { ...row, roles: loadOfficialRoles(db, officialId) };
}
