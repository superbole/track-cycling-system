import { randomUUID } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { isOfficialRole, type OfficialRole } from "@tcs/shared";
import type { AuditActor } from "../audit/write.js";
import { HttpClientError } from "../http/client-error.js";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { loadOfficialRoles } from "../rbac/load-roles.js";
import { createOfficialWithRoles } from "./meetings.js";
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
  singleUse?: boolean;
  label?: string | null;
};

export type IssueQrTokenInput = {
  officialId: string;
  /** Absolute expiry; defaults to end of meeting.end_date UTC. */
  expiresAt?: Date | string;
  publicUrl: string;
  actor: AuditActor;
  tokenId?: string;
  /** Single-use slot code: first scan claims it and binds the device (SPEC.md 5.1). */
  singleUse?: boolean;
  /** Optional slot label (initials, number); never required. */
  label?: string | null;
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
  single_use: number;
  label: string | null;
  claimed_at: string | null;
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

/** True when the row may be signed for login or print (not revoked, not past expires_at). */
export function isQrTokenUsable(row: TokenRow, now: Date = new Date()): boolean {
  if (row.revoked_at) {
    return false;
  }
  return new Date(row.expires_at).getTime() > now.getTime();
}

function readTokenRow(db: SqliteDatabase, tokenId: string): TokenRow | undefined {
  return db
    .prepare(
      `SELECT id, official_id, meeting_id, issued_at, expires_at,
              revoked_at, revoked_by, replaced_by, single_use, label, claimed_at
       FROM QrToken WHERE id = ?`,
    )
    .get(tokenId) as TokenRow | undefined;
}

type PreparedQrIssue = {
  tokenId: string;
  officialId: string;
  meetingId: string;
  issuedAt: string;
  expiresAt: string;
  compact: string;
  loginUrl: string;
  roles: OfficialRole[];
  name: string | null;
  actor: AuditActor;
  singleUse: boolean;
  label: string | null;
};

/**
 * Load the official, sign the JWS, and build the login URL.
 * Does not write to the database so re-issue can validate before revoke.
 */
async function prepareQrIssue(
  db: SqliteDatabase,
  privateKey: KeyObject,
  input: IssueQrTokenInput,
): Promise<PreparedQrIssue> {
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
    throw new HttpClientError("not_found", 404, "Official not found");
  }

  const roles = loadOfficialRoles(db, official.id);
  if (roles.length === 0) {
    throw new HttpClientError("bad_request", 400, "Official has no assigned roles");
  }

  const tokenId = input.tokenId ?? randomUUID();
  const issuedAtDate = new Date();
  const issuedAt = utcNowIso(issuedAtDate);
  const expiresAt = toExpiryIso(
    input.expiresAt ?? defaultExpiryFromMeetingEnd(official.meeting_end_date),
  );
  if (expiresAt <= issuedAt) {
    throw new HttpClientError("bad_request", 400, "Token expiry must be after issue time");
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

  return {
    tokenId,
    officialId: official.id,
    meetingId: official.meeting_id,
    issuedAt,
    expiresAt,
    compact,
    loginUrl,
    roles,
    name: official.person_name,
    actor: input.actor,
    singleUse: input.singleUse === true,
    label: input.label ?? null,
  };
}

function persistIssuedToken(db: SqliteDatabase, prepared: PreparedQrIssue): QrTokenRecord {
  db.prepare(
    `INSERT INTO QrToken (
      id, official_id, meeting_id, issued_at, expires_at,
      revoked_at, revoked_by, replaced_by, created_at, updated_at,
      single_use, label
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`,
  ).run(
    prepared.tokenId,
    prepared.officialId,
    prepared.meetingId,
    prepared.issuedAt,
    prepared.expiresAt,
    prepared.issuedAt,
    prepared.issuedAt,
    prepared.singleUse ? 1 : 0,
    prepared.label,
  );

  writeAuditEntry(db, {
    meetingId: prepared.meetingId,
    actor: prepared.actor,
    action: "token.issue",
    entity: "qr_token",
    entityId: prepared.tokenId,
    after: {
      officialId: prepared.officialId,
      roles: prepared.roles,
      expiresAt: prepared.expiresAt,
      ...(prepared.singleUse ? { singleUse: true, label: prepared.label } : {}),
      // Never store the compact token in the audit log.
    },
  });

  return {
    id: prepared.tokenId,
    officialId: prepared.officialId,
    meetingId: prepared.meetingId,
    issuedAt: prepared.issuedAt,
    expiresAt: prepared.expiresAt,
    revokedAt: null,
    revokedBy: null,
    replacedBy: null,
    compact: prepared.compact,
    loginUrl: prepared.loginUrl,
    roles: prepared.roles,
    name: prepared.name,
    singleUse: prepared.singleUse,
    label: prepared.label,
  };
}

/** Apply revocation writes. Caller owns the surrounding transaction. */
function applyRevoke(db: SqliteDatabase, input: RevokeQrTokenInput, row: TokenRow): void {
  if (row.revoked_at) {
    return;
  }

  const now = utcNowIso();
  const revokedBy = input.actor.tokenId ?? input.actor.role;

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
  return issueQrTokenWithAfterPersist(db, privateKey, input);
}

/** Issue after async JWS signing; optional hook runs in the same DB transaction as persist + audit. */
export async function issueQrTokenWithAfterPersist(
  db: SqliteDatabase,
  privateKey: KeyObject,
  input: IssueQrTokenInput,
  afterPersist?: (record: QrTokenRecord) => void,
): Promise<QrTokenRecord> {
  const prepared = await prepareQrIssue(db, privateKey, input);
  return db.transaction(() => {
    const record = persistIssuedToken(db, prepared);
    afterPersist?.(record);
    return record;
  })();
}

/**
 * Revoke a token and end all of its active sessions immediately (SPEC.md 5.1, 5.2).
 */
export function revokeQrToken(db: SqliteDatabase, input: RevokeQrTokenInput): TokenRow {
  return revokeQrTokenWithAfterPersist(db, input);
}

/** Revoke (or no-op if already revoked) with optional hook in the same transaction. */
export function revokeQrTokenWithAfterPersist(
  db: SqliteDatabase,
  input: RevokeQrTokenInput,
  afterRevoke?: () => void,
): TokenRow {
  const row = readTokenRow(db, input.tokenId);
  if (!row) {
    throw new HttpClientError("not_found", 404, "Token not found");
  }

  return db.transaction(() => {
    const current = readTokenRow(db, input.tokenId);
    if (!current) {
      throw new HttpClientError("not_found", 404, "Token not found");
    }
    if (!current.revoked_at) {
      applyRevoke(db, input, current);
    }
    afterRevoke?.();
    return readTokenRow(db, input.tokenId)!;
  })();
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
    /** When set, revoke this active token instead of the latest active token for the official. */
    revokeTokenId?: string;
  },
): Promise<QrTokenRecord> {
  const { issued } = await reissueQrTokenWithAfterPersist(db, privateKey, input);
  return issued;
}

export type ReissueQrTokenResult = {
  issued: QrTokenRecord;
  revokedAt: string;
};

/**
 * Mint a replacement and revoke a specific prior token in one transaction (after async sign).
 */
export async function reissueQrTokenWithAfterPersist(
  db: SqliteDatabase,
  privateKey: KeyObject,
  input: {
    officialId: string;
    publicUrl: string;
    actor: AuditActor;
    reason?: string | null;
    expiresAt?: Date | string;
    revokeTokenId?: string;
  },
  afterReissue?: (result: ReissueQrTokenResult) => void,
): Promise<ReissueQrTokenResult> {
  const replacementId = randomUUID();
  // A re-issued slot code stays a single-use slot code with the same label;
  // the old code and its device binding are revoked below.
  const previous = input.revokeTokenId ? readTokenRow(db, input.revokeTokenId) : undefined;
  const inheritSingleUse = previous?.single_use === 1;
  const prepared = await prepareQrIssue(db, privateKey, {
    ...(inheritSingleUse ? { singleUse: true, label: previous?.label ?? null } : {}),
    officialId: input.officialId,
    publicUrl: input.publicUrl,
    actor: input.actor,
    tokenId: replacementId,
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
  });

  return db.transaction(() => {
    let tokenToRevoke: string | undefined;
    if (input.revokeTokenId) {
      const targeted = readTokenRow(db, input.revokeTokenId);
      if (!targeted || targeted.revoked_at) {
        throw new HttpClientError("token_already_revoked", 409, "This token is already revoked");
      }
      if (targeted.official_id !== input.officialId) {
        throw new HttpClientError("not_found", 404, "Token not found");
      }
      tokenToRevoke = targeted.id;
    } else {
      const active = db
        .prepare(
          `SELECT id FROM QrToken
           WHERE official_id = ? AND revoked_at IS NULL
           ORDER BY issued_at DESC
           LIMIT 1`,
        )
        .get(input.officialId) as { id: string } | undefined;
      tokenToRevoke = active?.id;
    }

    const issued = persistIssuedToken(db, prepared);
    if (tokenToRevoke) {
      const row = readTokenRow(db, tokenToRevoke);
      if (row && !row.revoked_at) {
        applyRevoke(
          db,
          {
            tokenId: tokenToRevoke,
            actor: input.actor,
            reason: input.reason ?? "reissue",
            replacedBy: issued.id,
          },
          row,
        );
      }
    }

    const revokedRow = tokenToRevoke ? readTokenRow(db, tokenToRevoke) : undefined;
    const revokedAt = revokedRow?.revoked_at ?? utcNowIso();
    const result: ReissueQrTokenResult = { issued, revokedAt };
    afterReissue?.(result);
    return result;
  })();
}

export function getQrToken(db: SqliteDatabase, tokenId: string): TokenRow | undefined {
  return readTokenRow(db, tokenId);
}

/**
 * Re-sign an active token for display/print (same jti; SPEC.md 5.2 display claims).
 * Returns null when the token is missing or revoked.
 */
export async function materializeActiveQrToken(
  db: SqliteDatabase,
  privateKey: KeyObject,
  tokenId: string,
  publicUrl: string,
): Promise<QrTokenRecord | null> {
  const row = readTokenRow(db, tokenId);
  if (!row || !isQrTokenUsable(row)) {
    return null;
  }
  // A claimed single-use code is dead and must never be shown again.
  if (row.single_use === 1 && row.claimed_at) {
    return null;
  }
  const prepared = await prepareQrIssue(db, privateKey, {
    officialId: row.official_id,
    publicUrl,
    actor: { role: "system_admin" },
    tokenId: row.id,
    expiresAt: row.expires_at,
    singleUse: row.single_use === 1,
    label: row.label,
  });
  return {
    id: row.id,
    officialId: row.official_id,
    meetingId: row.meeting_id,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    revokedAt: null,
    revokedBy: null,
    replacedBy: row.replaced_by,
    compact: prepared.compact,
    loginUrl: prepared.loginUrl,
    roles: prepared.roles,
    name: prepared.name,
    singleUse: row.single_use === 1,
    label: row.label,
  };
}

export function displayRolesFromClaims(roles: unknown): OfficialRole[] {
  if (!Array.isArray(roles)) {
    return [];
  }
  return roles.filter(
    (role): role is OfficialRole => typeof role === "string" && isOfficialRole(role),
  );
}

export type MintSlotCodesInput = {
  meetingId: string;
  role: OfficialRole;
  slots: number;
  /** One optional label per slot (index-aligned). */
  labels?: ReadonlyArray<string | null | undefined>;
  publicUrl: string;
  actor: AuditActor;
};

/**
 * Mint one single-use code per slot for a role (SPEC.md 5.1).
 * Each slot is an anonymous Official row with the role assigned and no person
 * data; the optional label lives on the token. Device binding happens at scan.
 * `afterPersist` runs in the same transaction as the token inserts.
 */
export async function mintSlotCodes(
  db: SqliteDatabase,
  privateKey: KeyObject,
  input: MintSlotCodesInput,
  afterPersist?: (records: QrTokenRecord[]) => void,
): Promise<QrTokenRecord[]> {
  if (input.role === "live_screen") {
    throw new HttpClientError(
      "bad_request",
      400,
      "The live screen keeps its own anonymous read-only token",
    );
  }
  const officialIds: string[] = [];
  try {
    const prepared: PreparedQrIssue[] = [];
    for (let slot = 0; slot < input.slots; slot += 1) {
      const official = createOfficialWithRoles(
        db,
        { meetingId: input.meetingId, roles: [input.role], personName: null },
        { actor: input.actor, audit: true },
      );
      officialIds.push(official.id);
      prepared.push(
        await prepareQrIssue(db, privateKey, {
          officialId: official.id,
          publicUrl: input.publicUrl,
          actor: input.actor,
          singleUse: true,
          label: input.labels?.[slot] ?? null,
        }),
      );
    }
    return db.transaction(() => {
      const records = prepared.map((entry) => persistIssuedToken(db, entry));
      afterPersist?.(records);
      return records;
    })();
  } catch (error) {
    // Drop slot officials that never received a code.
    db.transaction(() => {
      for (const id of officialIds) {
        const hasToken = db.prepare(`SELECT 1 AS ok FROM QrToken WHERE official_id = ?`).get(id);
        if (!hasToken) {
          db.prepare(`DELETE FROM OfficialAssignment WHERE official_id = ?`).run(id);
          db.prepare(`DELETE FROM Official WHERE id = ?`).run(id);
        }
      }
    })();
    throw error;
  }
}
