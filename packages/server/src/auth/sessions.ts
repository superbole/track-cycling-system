import { randomUUID } from "node:crypto";
import { isOfficialRole, type AuthMeResponse, type OfficialRole } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { loadOfficialRoles } from "../rbac/load-roles.js";
import type { RequestAuth } from "./types.js";

const DEFAULT_ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

export type SessionRow = {
  id: string;
  token_id: string | null;
  device_label: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ended_at: string | null;
  demo_role: string | null;
};

export type CreateOfficialSessionInput = {
  tokenId: string;
  deviceLabel?: string | null;
  expiresAt: string;
  sessionId?: string;
};

export type CreateSystemAdminSessionInput = {
  deviceLabel?: string | null;
  /** Absolute expiry; defaults to 12 hours from now. */
  expiresAt?: string;
  sessionId?: string;
};

type OfficialSessionJoin = {
  session_id: string;
  token_id: string;
  session_expires_at: string;
  session_ended_at: string | null;
  token_revoked_at: string | null;
  token_expires_at: string;
  official_id: string;
  meeting_id: string;
  person_name: string | null;
  meeting_closed_at: string | null;
};

function readSession(db: SqliteDatabase, sessionId: string): SessionRow | undefined {
  return db
    .prepare(
      `SELECT id, token_id, device_label, created_at, last_seen_at, expires_at, ended_at, demo_role
       FROM Session WHERE id = ?`,
    )
    .get(sessionId) as SessionRow | undefined;
}

function parseDemoRole(value: string | null | undefined): OfficialRole | null {
  if (!value || !isOfficialRole(value)) {
    return null;
  }
  return value;
}

/** Read the demo-mode role overlay for a System Admin session. */
export function readSessionDemoRole(db: SqliteDatabase, sessionId: string): OfficialRole | null {
  const session = readSession(db, sessionId);
  return parseDemoRole(session?.demo_role);
}

/** Set or clear the demo-mode role overlay (null = System Admin screen). */
export function setSessionDemoRole(
  db: SqliteDatabase,
  sessionId: string,
  demoRole: OfficialRole | null,
): void {
  const now = utcNowIso();
  db.prepare(`UPDATE Session SET demo_role = ?, last_seen_at = ? WHERE id = ?`).run(
    demoRole,
    now,
    sessionId,
  );
}

/** Create a session for a QR login (SPEC.md 3.2 Session, 5.1). */
export function createOfficialSession(
  db: SqliteDatabase,
  input: CreateOfficialSessionInput,
): SessionRow {
  const id = input.sessionId ?? randomUUID();
  const now = utcNowIso();
  db.prepare(
    `INSERT INTO Session (
      id, token_id, device_label, created_at, last_seen_at, expires_at, ended_at, demo_role
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)`,
  ).run(id, input.tokenId, input.deviceLabel ?? null, now, now, input.expiresAt);
  return readSession(db, id)!;
}

/**
 * Create a System Admin session (token_id NULL). Used by admin password
 * login and tests (SPEC.md 5.4).
 */
export function createSystemAdminSession(
  db: SqliteDatabase,
  input: CreateSystemAdminSessionInput = {},
): SessionRow {
  const id = input.sessionId ?? randomUUID();
  const now = utcNowIso();
  const expiresAt = input.expiresAt ?? utcNowIso(new Date(Date.now() + DEFAULT_ADMIN_SESSION_MS));
  db.prepare(
    `INSERT INTO Session (
      id, token_id, device_label, created_at, last_seen_at, expires_at, ended_at, demo_role
    ) VALUES (?, NULL, ?, ?, ?, ?, NULL, NULL)`,
  ).run(id, input.deviceLabel ?? null, now, now, expiresAt);
  return readSession(db, id)!;
}

/** End one session (logout). */
export function endSession(db: SqliteDatabase, sessionId: string, at: string = utcNowIso()): void {
  db.prepare(`UPDATE Session SET ended_at = ? WHERE id = ? AND ended_at IS NULL`).run(
    at,
    sessionId,
  );
}

/** End every active session for a QR token (revoke / re-issue). */
export function endSessionsForToken(
  db: SqliteDatabase,
  tokenId: string,
  at: string = utcNowIso(),
): number {
  const result = db
    .prepare(`UPDATE Session SET ended_at = ? WHERE token_id = ? AND ended_at IS NULL`)
    .run(at, tokenId);
  return result.changes;
}

function touchSession(db: SqliteDatabase, sessionId: string, at: string): void {
  db.prepare(`UPDATE Session SET last_seen_at = ? WHERE id = ?`).run(at, sessionId);
}

/**
 * Resolve a session id into RequestAuth, or null when missing/expired/revoked.
 * Official roles are not embedded here; load them via RBAC on each request.
 */
export function resolveAuthFromSessionId(
  db: SqliteDatabase,
  sessionId: string,
  now: Date = new Date(),
): RequestAuth | null {
  const nowIso = utcNowIso(now);
  const session = readSession(db, sessionId);
  if (!session || session.ended_at) {
    return null;
  }
  if (session.expires_at <= nowIso) {
    endSession(db, sessionId, nowIso);
    return null;
  }

  if (!session.token_id) {
    touchSession(db, sessionId, nowIso);
    return {
      kind: "system_admin",
      sessionId,
      demoRole: parseDemoRole(session.demo_role),
    };
  }

  const joined = db
    .prepare(
      `SELECT
         s.id AS session_id,
         s.token_id AS token_id,
         s.expires_at AS session_expires_at,
         s.ended_at AS session_ended_at,
         t.revoked_at AS token_revoked_at,
         t.expires_at AS token_expires_at,
         o.id AS official_id,
         o.meeting_id AS meeting_id,
         o.person_name AS person_name,
         m.closed_at AS meeting_closed_at
       FROM Session s
       JOIN QrToken t ON t.id = s.token_id
       JOIN Official o ON o.id = t.official_id
       JOIN Meeting m ON m.id = t.meeting_id
       WHERE s.id = ?`,
    )
    .get(sessionId) as OfficialSessionJoin | undefined;

  if (!joined) {
    return null;
  }
  if (joined.token_revoked_at) {
    endSession(db, sessionId, nowIso);
    return null;
  }
  if (joined.token_expires_at <= nowIso) {
    endSession(db, sessionId, nowIso);
    return null;
  }
  if (joined.meeting_closed_at && joined.meeting_closed_at <= nowIso) {
    endSession(db, sessionId, nowIso);
    return null;
  }

  touchSession(db, sessionId, nowIso);
  return {
    kind: "official",
    sessionId,
    officialId: joined.official_id,
    meetingId: joined.meeting_id,
    tokenId: joined.token_id,
  };
}

export type BuildAuthMeOptions = {
  /** Whether TCS_DEMO_MODE=true on the server. */
  demoMode?: boolean;
  tokenRoles?: readonly OfficialRole[];
};

export function buildAuthMeResponse(
  db: SqliteDatabase,
  auth: RequestAuth,
  options: BuildAuthMeOptions = {},
): AuthMeResponse {
  const tokenRoles = options.tokenRoles ?? [];

  if (auth.kind === "system_admin") {
    return {
      kind: "system_admin",
      sessionId: auth.sessionId,
      roles: ["system_admin"],
      demoMode: options.demoMode === true,
      // Ignore a leftover overlay after TCS_DEMO_MODE is turned off.
      demoRole: options.demoMode === true ? (auth.demoRole ?? null) : null,
    };
  }

  const official = db
    .prepare(`SELECT person_name FROM Official WHERE id = ?`)
    .get(auth.officialId) as { person_name: string | null } | undefined;

  const roles = loadOfficialRoles(db, auth.officialId);
  return {
    kind: "official",
    sessionId: auth.sessionId,
    meetingId: auth.meetingId,
    officialId: auth.officialId,
    tokenId: auth.tokenId,
    name: official?.person_name ?? null,
    roles,
    tokenRoles: [...tokenRoles],
  };
}

export function countActiveSessionsForToken(db: SqliteDatabase, tokenId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM Session
       WHERE token_id = ? AND ended_at IS NULL`,
    )
    .get(tokenId) as { n: number };
  return row.n;
}
