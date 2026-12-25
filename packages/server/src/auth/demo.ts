import { isOfficialRole, type OfficialRole, SYSTEM_ADMIN_ROLE } from "@tcs/shared";
import { writeAuditEntry } from "../audit/write.js";
import type { SqliteDatabase } from "../db/open.js";
import { readSessionDemoRole, setSessionDemoRole } from "./sessions.js";

export type DemoSwitchTarget = OfficialRole | typeof SYSTEM_ADMIN_ROLE;

export type DemoSwitchSuccess = {
  ok: true;
  demoRole: OfficialRole | null;
};

export type DemoSwitchFailure = {
  ok: false;
  status: 403 | 404;
  code: "forbidden" | "demo_disabled" | "not_found";
  message: string;
};

export type DemoSwitchResult = DemoSwitchSuccess | DemoSwitchFailure;

/**
 * Switch a System Admin session into (or out of) an official role screen
 * without scanning a QR code (SPEC.md 5.5). The underlying session stays
 * System Admin so the caller can always return.
 */
export function switchDemoRole(
  db: SqliteDatabase,
  input: {
    sessionId: string;
    target: DemoSwitchTarget;
    demoModeEnabled: boolean;
    isSystemAdmin: boolean;
  },
): DemoSwitchResult {
  if (!input.demoModeEnabled) {
    return {
      ok: false,
      status: 404,
      code: "demo_disabled",
      message: "Not found",
    };
  }

  if (!input.isSystemAdmin) {
    return {
      ok: false,
      status: 403,
      code: "forbidden",
      message: "System Admin access required",
    };
  }

  const nextRole: OfficialRole | null =
    input.target === SYSTEM_ADMIN_ROLE ? null : isOfficialRole(input.target) ? input.target : null;

  if (input.target !== SYSTEM_ADMIN_ROLE && nextRole === null) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Not found",
    };
  }

  const before = readSessionDemoRole(db, input.sessionId);

  const run = db.transaction(() => {
    setSessionDemoRole(db, input.sessionId, nextRole);
    writeAuditEntry(db, {
      meetingId: null,
      actor: { role: "system_admin" },
      action: "demo.switch_role",
      entity: "session",
      entityId: input.sessionId,
      before: { demoRole: before },
      after: { demoRole: nextRole },
      reason: nextRole ? `Enter demo role ${nextRole}` : "Exit demo role to system_admin",
    });
  });
  run();

  return { ok: true, demoRole: nextRole };
}
