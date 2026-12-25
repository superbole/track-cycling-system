import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { adminPasswordsEqual } from "./password.js";
import { createSystemAdminSession, type SessionRow } from "./sessions.js";

export type AdminLoginSuccess = {
  ok: true;
  session: SessionRow;
  maxAgeSeconds: number;
};

export type AdminLoginFailure = {
  ok: false;
  status: 401 | 503;
  code: "unauthorized" | "admin_login_disabled";
  message: string;
};

export type AdminLoginResult = AdminLoginSuccess | AdminLoginFailure;

export type AdminLoginInput = {
  password: string;
  deviceLabel?: string | null;
  /**
   * Write `auth.login_failed` audit rows. Set false after the IP failure
   * budget is exhausted so a flood cannot grow the audit table unbounded.
   */
  auditFailures?: boolean;
};

const DEFAULT_ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

/**
 * System Admin password login (SPEC.md 5.4).
 * Disabled (503) when TCS_ADMIN_PASSWORD is unset or empty.
 */
export function loginWithAdminPassword(
  db: SqliteDatabase,
  configuredPassword: string | undefined,
  input: AdminLoginInput,
  now: Date = new Date(),
): AdminLoginResult {
  const auditFailures = input.auditFailures !== false;

  if (configuredPassword === undefined || configuredPassword === "") {
    return {
      ok: false,
      status: 503,
      code: "admin_login_disabled",
      message: "System Admin login is not configured",
    };
  }

  if (!adminPasswordsEqual(input.password, configuredPassword)) {
    if (auditFailures) {
      writeAuditEntry(db, {
        meetingId: null,
        actor: { role: "anonymous" },
        action: "auth.login_failed",
        entity: "session",
        entityId: "admin",
        after: { code: "unauthorized", method: "admin_password" },
      });
    }
    return {
      ok: false,
      status: 401,
      code: "unauthorized",
      message: "Invalid credentials",
    };
  }

  const expiresAt = new Date(now.getTime() + DEFAULT_ADMIN_SESSION_MS).toISOString();
  const run = db.transaction(() => {
    const session = createSystemAdminSession(db, {
      deviceLabel: input.deviceLabel ?? null,
      expiresAt,
    });

    writeAuditEntry(db, {
      meetingId: null,
      actor: { role: "system_admin" },
      action: "auth.login",
      entity: "session",
      entityId: session.id,
      after: {
        method: "admin_password",
        deviceLabel: input.deviceLabel ?? null,
      },
    });

    return session;
  });
  const session = run();

  const maxAgeSeconds = Math.max(
    1,
    Math.floor((new Date(expiresAt).getTime() - now.getTime()) / 1000),
  );

  return { ok: true, session, maxAgeSeconds };
}
