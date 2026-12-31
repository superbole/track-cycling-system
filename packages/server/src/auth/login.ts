import type { KeyObject } from "node:crypto";
import type { DevicePublicKey, OfficialRole } from "@tcs/shared";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { loadOfficialRoles } from "../rbac/load-roles.js";
import { createOfficialSession, type SessionRow } from "./sessions.js";
import { verifyQrTokenJws } from "./token-crypto.js";

export type LoginSuccess = {
  ok: true;
  session: SessionRow;
  officialId: string;
  meetingId: string;
  tokenId: string;
  name: string | null;
  tokenRoles: OfficialRole[];
  maxAgeSeconds: number;
};

export type LoginFailure = {
  ok: false;
  status: 400 | 401 | 403;
  code:
    | "invalid_token"
    | "token_expired"
    | "token_revoked"
    | "wrong_meeting"
    | "token_already_claimed"
    | "device_key_required";
  message: string;
};

export type LoginResult = LoginSuccess | LoginFailure;

export type QrLoginInput = {
  token: string;
  deviceLabel?: string | null;
  /** Device public key registered when a single-use code is claimed (SPEC.md 5.1). */
  devicePublicKey?: DevicePublicKey;
  /** Optional meeting the client believes it is joining (when provided). */
  expectedMeetingId?: string;
  /**
   * Write `auth.login_failed` audit rows. Set false after the IP failure
   * budget is exhausted so a flood cannot grow the audit table unbounded.
   */
  auditFailures?: boolean;
};

type TokenJoinRow = {
  id: string;
  official_id: string;
  meeting_id: string;
  expires_at: string;
  revoked_at: string | null;
  person_name: string | null;
  meeting_closed_at: string | null;
  single_use: number;
  claimed_at: string | null;
};

function failure(
  status: LoginFailure["status"],
  code: LoginFailure["code"],
  message: string,
): LoginFailure {
  return { ok: false, status, code, message };
}

function auditLoginFailure(
  db: SqliteDatabase,
  input: {
    meetingId?: string | null;
    tokenId?: string | null;
    code: string;
  },
): void {
  writeAuditEntry(db, {
    meetingId: input.meetingId ?? null,
    actor: {
      tokenId: input.tokenId ?? null,
      role: "anonymous",
    },
    action: "auth.login_failed",
    entity: "session",
    entityId: input.tokenId ?? "unknown",
    after: { code: input.code },
    // Never include the presented token material.
  });
}

/**
 * Exchange a QR JWS for a session (SPEC.md 5.2).
 * Verifies signature, meeting binding, expiry and revocation.
 */
export async function loginWithQrToken(
  db: SqliteDatabase,
  publicKey: KeyObject,
  input: QrLoginInput,
  now: Date = new Date(),
): Promise<LoginResult> {
  const auditFailures = input.auditFailures !== false;
  const verified = await verifyQrTokenJws(publicKey, input.token);
  if (!verified.ok) {
    const code = verified.reason === "expired" ? "token_expired" : "invalid_token";
    if (auditFailures) {
      auditLoginFailure(db, { code });
    }
    return failure(
      401,
      code,
      verified.reason === "expired" ? "Token has expired" : "Invalid or malformed token",
    );
  }

  const { claims } = verified;
  const nowIso = utcNowIso(now);

  const row = db
    .prepare(
      `SELECT t.id, t.official_id, t.meeting_id, t.expires_at, t.revoked_at,
              o.person_name, m.closed_at AS meeting_closed_at,
              t.single_use, t.claimed_at
       FROM QrToken t
       JOIN Official o ON o.id = t.official_id
       JOIN Meeting m ON m.id = t.meeting_id
       WHERE t.id = ?`,
    )
    .get(claims.jti) as TokenJoinRow | undefined;

  if (!row) {
    if (auditFailures) {
      auditLoginFailure(db, { tokenId: claims.jti, meetingId: claims.mid, code: "invalid_token" });
    }
    return failure(401, "invalid_token", "Invalid or malformed token");
  }

  if (row.meeting_id !== claims.mid) {
    if (auditFailures) {
      auditLoginFailure(db, {
        tokenId: claims.jti,
        meetingId: row.meeting_id,
        code: "wrong_meeting",
      });
    }
    return failure(403, "wrong_meeting", "Token is not valid for this meeting");
  }

  if (input.expectedMeetingId && input.expectedMeetingId !== row.meeting_id) {
    if (auditFailures) {
      auditLoginFailure(db, {
        tokenId: claims.jti,
        meetingId: row.meeting_id,
        code: "wrong_meeting",
      });
    }
    return failure(403, "wrong_meeting", "Token is not valid for this meeting");
  }

  if (row.revoked_at) {
    if (auditFailures) {
      auditLoginFailure(db, {
        tokenId: claims.jti,
        meetingId: row.meeting_id,
        code: "token_revoked",
      });
    }
    return failure(401, "token_revoked", "Token has been revoked");
  }

  if (row.expires_at <= nowIso || claims.exp * 1000 <= now.getTime()) {
    if (auditFailures) {
      auditLoginFailure(db, {
        tokenId: claims.jti,
        meetingId: row.meeting_id,
        code: "token_expired",
      });
    }
    return failure(401, "token_expired", "Token has expired");
  }

  if (row.meeting_closed_at && row.meeting_closed_at <= nowIso) {
    if (auditFailures) {
      auditLoginFailure(db, {
        tokenId: claims.jti,
        meetingId: row.meeting_id,
        code: "token_expired",
      });
    }
    return failure(401, "token_expired", "Token has expired");
  }

  const singleUse = row.single_use === 1;
  if (singleUse) {
    if (row.claimed_at) {
      if (auditFailures) {
        auditLoginFailure(db, {
          tokenId: claims.jti,
          meetingId: row.meeting_id,
          code: "token_already_claimed",
        });
      }
      return failure(
        403,
        "token_already_claimed",
        "This code has already been used on a device. Ask the Race Secretary to re-issue it.",
      );
    }
    if (!input.devicePublicKey) {
      if (auditFailures) {
        auditLoginFailure(db, {
          tokenId: claims.jti,
          meetingId: row.meeting_id,
          code: "device_key_required",
        });
      }
      return failure(
        400,
        "device_key_required",
        "This browser could not create a device key. Use a current browser and try again.",
      );
    }
  }

  const sessionExpiresAt =
    row.meeting_closed_at && row.meeting_closed_at < row.expires_at
      ? row.meeting_closed_at
      : row.expires_at;

  // DB roles are authoritative; token roles are display-only (SPEC.md 5.2).
  const dbRoles = loadOfficialRoles(db, row.official_id);
  const actorRole = dbRoles[0] ?? "official";

  const run = db.transaction((): SessionRow | null => {
    if (singleUse) {
      // Atomic claim: only one scan can flip claimed_at from NULL.
      const claimed = db
        .prepare(
          `UPDATE QrToken
           SET claimed_at = ?, device_public_key = ?, updated_at = ?
           WHERE id = ? AND claimed_at IS NULL AND revoked_at IS NULL`,
        )
        .run(nowIso, JSON.stringify(input.devicePublicKey), nowIso, row.id);
      if (claimed.changes === 0) {
        return null;
      }
    }

    const session = createOfficialSession(db, {
      tokenId: row.id,
      deviceLabel: input.deviceLabel ?? null,
      expiresAt: sessionExpiresAt,
    });

    if (singleUse) {
      writeAuditEntry(db, {
        meetingId: row.meeting_id,
        actor: { tokenId: row.id, role: actorRole, name: row.person_name },
        action: "auth.claim",
        entity: "qr_token",
        entityId: row.id,
        after: { claimedAt: nowIso, deviceBound: true },
        // The device public key is not written to the audit log.
      });
    }

    writeAuditEntry(db, {
      meetingId: row.meeting_id,
      actor: {
        tokenId: row.id,
        role: actorRole,
        name: row.person_name,
      },
      action: "auth.login",
      entity: "session",
      entityId: session.id,
      after: {
        tokenId: row.id,
        officialId: row.official_id,
        deviceLabel: input.deviceLabel ?? null,
        roles: dbRoles,
      },
    });

    return session;
  });
  const session = run();
  if (!session) {
    if (auditFailures) {
      auditLoginFailure(db, {
        tokenId: claims.jti,
        meetingId: row.meeting_id,
        code: "token_already_claimed",
      });
    }
    return failure(
      403,
      "token_already_claimed",
      "This code has already been used on a device. Ask the Race Secretary to re-issue it.",
    );
  }

  const maxAgeSeconds = Math.max(
    1,
    Math.floor((new Date(sessionExpiresAt).getTime() - now.getTime()) / 1000),
  );

  return {
    ok: true,
    session,
    officialId: row.official_id,
    meetingId: row.meeting_id,
    tokenId: row.id,
    name: row.person_name,
    tokenRoles: claims.roles,
    maxAgeSeconds,
  };
}
