import { randomUUID } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { isOfficialRole, type OfficialRole } from "@tcs/shared";
import type { AuditActor } from "../audit/write.js";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { loadOfficialRoles } from "../rbac/load-roles.js";
import { buildQrLoginUrl } from "./qr-url.js";
import { endSessionsForToken } from "./sessions.js";
import { signQrToken } from "./token-crypto.js";

export type QrTokenRecord = {
  id: string;
  officialId: string;
  meetingId: string;
  issuedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  replacedBy: string | null;
  compact: string;
  loginUrl: string;
  roles: OfficialRole[];
  name: string | null;
};

export type IssueQrTokenInput = {
  officialId: string;
  /** Absolute expiry; defaults to end of meeting.end_date UTC. */
  expiresAt?: Date | string;
  publicUrl: string;
  actor: AuditActor;
  tokenId?: string;
};

export type RevokeQrTokenInput = {
  tokenId: string;
  actor: AuditActor;
  reason?: string | null;
  /** When re-issuing, the replacement token id. */
  replacedBy?: string | null;
};

type OfficialLookup = {
  id: string;
  meeting_id: string;
  person_name: string | null;
  meeting_end_date: string;
  meeting_closed_at: string | null;
};

type TokenRow = {
  id: string;
  official_id: string;
  meeting_id: string;
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  replaced_by: string | null;
};

function defaultExpiryFromMeetingEnd(endDate: string): Date {
  // End of meeting end_date in UTC.
  return new Date(`${endDate}T23:59:59.999Z`);
}

function toExpiryIso(value: Date | string): string {
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("Invalid expiresAt");
    }
    return parsed.toISOString();
  }
  return value.toISOString();
}

function readTokenRow(db: SqliteDatabase, tokenId: string): TokenRow | undefined {
  return db
    .prepare(
      `SELECT id, official_id, meeting_id, issued_at, expires_at,
              revoked_at, revoked_by, replaced_by
       FROM QrToken WHERE id = ?`,
    )
    .get(tokenId) as TokenRow | undefined;
}

/**
 * Issue an Ed25519-signed QR token for an official (SPEC.md 5.1, 5.2).
 * Roles in the JWS are display-only; OfficialAssignment is authoritative.
 */
export async function issueQrToken(
  db: SqliteDatabase,
  privateKey: KeyObject,
  input: IssueQrTokenInput,
): Promise<QrTokenRecord> {
  const official = db
    .prepare(
      `SELECT o.id, o.meeting_id, o.person_name,
              m.end_date AS meeting_end_date, m.closed_at AS meeting_closed_at
       FROM Official o
       JOIN Meeting m ON m.id = o.meeting_id
       WHERE o.id = ?`,
    )
    .get(input.officialId) as OfficialLookup | undefined;

  if (!official) {
    throw new Error("Official not found");
  }

  const roles = loadOfficialRoles(db, official.id);
  if (roles.length === 0) {
    throw new Error("Official has no roles");
  }

  const tokenId = input.tokenId ?? randomUUID();
  const issuedAtDate = new Date();
  const issuedAt = utcNowIso(issuedAtDate);
  const expiresAt = toExpiryIso(
    input.expiresAt ?? defaultExpiryFromMeetingEnd(official.meeting_end_date),
  );
  if (expiresAt <= issuedAt) {
    throw new Error("expiresAt must be after issuedAt");
  }

  const compact = await signQrToken(privateKey, {
    tokenId,
    meetingId: official.meeting_id,
    roles,
    name: official.person_name,
    issuedAt: issuedAtDate,
    expiresAt: new Date(expiresAt),
  });
  const loginUrl = buildQrLoginUrl(input.publicUrl, compact);

  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO QrToken (
        id, official_id, meeting_id, issued_at, expires_at,
        revoked_at, revoked_by, replaced_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
    ).run(tokenId, official.id, official.meeting_id, issuedAt, expiresAt, issuedAt, issuedAt);

    writeAuditEntry(db, {
      meetingId: official.meeting_id,
      actor: input.actor,
      action: "token.issue",
      entity: "qr_token",
      entityId: tokenId,
      after: {
        officialId: official.id,
        roles,
        expiresAt,
        // Never store the compact token in the audit log.
      },
    });
  });
  run();

  return {
    id: tokenId,
    officialId: official.id,
    meetingId: official.meeting_id,
    issuedAt,
    expiresAt,
    revokedAt: null,
    revokedBy: null,
    replacedBy: null,
    compact,
    loginUrl,
    roles,
    name: official.person_name,
  };
}

/**
 * Revoke a token and end all of its active sessions immediately (SPEC.md 5.1, 5.2).
 */
export function revokeQrToken(db: SqliteDatabase, input: RevokeQrTokenInput): TokenRow {
  const row = readTokenRow(db, input.tokenId);
  if (!row) {
    throw new Error("Token not found");
  }
  if (row.revoked_at) {
    return row;
  }

  const now = utcNowIso();
  const revokedBy = input.actor.tokenId ?? input.actor.role;

  const run = db.transaction(() => {
    db.prepare(
      `UPDATE QrToken
       SET revoked_at = ?, revoked_by = ?, replaced_by = COALESCE(?, replaced_by), updated_at = ?
       WHERE id = ? AND revoked_at IS NULL`,
    ).run(now, revokedBy, input.replacedBy ?? null, now, input.tokenId);

    endSessionsForToken(db, input.tokenId, now);

    writeAuditEntry(db, {
      meetingId: row.meeting_id,
      actor: input.actor,
      action: "token.revoke",
      entity: "qr_token",
      entityId: input.tokenId,
      before: { revokedAt: null },
      after: {
        revokedAt: now,
        replacedBy: input.replacedBy ?? null,
      },
      reason: input.reason ?? null,
    });
  });
  run();

  return readTokenRow(db, input.tokenId)!;
}

/**
 * Revoke the current active token for an official (if any) and issue a replacement.
 */
export async function reissueQrToken(
  db: SqliteDatabase,
  privateKey: KeyObject,
  input: {
    officialId: string;
    publicUrl: string;
    actor: AuditActor;
    reason?: string | null;
    expiresAt?: Date | string;
  },
): Promise<QrTokenRecord> {
  const active = db
    .prepare(
      `SELECT id FROM QrToken
       WHERE official_id = ? AND revoked_at IS NULL
       ORDER BY issued_at DESC
       LIMIT 1`,
    )
    .get(input.officialId) as { id: string } | undefined;

  const replacementId = randomUUID();
  if (active) {
    // End old sessions before the replacement can be used.
    revokeQrToken(db, {
      tokenId: active.id,
      actor: input.actor,
      reason: input.reason ?? "reissue",
      replacedBy: replacementId,
    });
  }

  return issueQrToken(db, privateKey, {
    officialId: input.officialId,
    publicUrl: input.publicUrl,
    actor: input.actor,
    tokenId: replacementId,
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  });
}

export function getQrToken(db: SqliteDatabase, tokenId: string): TokenRow | undefined {
  return readTokenRow(db, tokenId);
}

export function displayRolesFromClaims(roles: unknown): OfficialRole[] {
  if (!Array.isArray(roles)) {
    return [];
  }
  return roles.filter(
    (role): role is OfficialRole => typeof role === "string" && isOfficialRole(role),
  );
}
