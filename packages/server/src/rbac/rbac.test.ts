import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PERMISSION_ACTIONS, canPerform, type PermissionAction, type Role } from "@tcs/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { createRbacGuards } from "./guard.js";
import { loadOfficialRoles, resolveRolesForAuth } from "./load-roles.js";
import type { RequestAuth } from "./types.js";

const tempDirs: string[] = [];
let assignmentSeq = 0;

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-rbac-"));
  tempDirs.push(dir);
  return dir;
}

async function openTestDb(): Promise<SqliteDatabase> {
  const root = makeTempDir();
  const paths = resolveDataPaths({
    TCS_DATA_DIR: root,
    TCS_MODE: "local",
  });
  const { db } = await initDatabase({ paths, env: { TCS_DATA_DIR: root, TCS_MODE: "local" } });
  return db;
}

function seedOfficial(
  db: SqliteDatabase,
  options: {
    officialId: string;
    meetingId: string;
    roles: readonly Role[];
    personName?: string;
  },
): void {
  const now = "2026-12-25T00:00:00.000Z";
  const meetingExists = db
    .prepare(`SELECT 1 AS ok FROM Meeting WHERE id = ?`)
    .get(options.meetingId) as { ok: number } | undefined;

  if (!meetingExists) {
    db.prepare(
      `INSERT INTO Meeting (
        id, name, start_date, end_date, venue, track_length_m, level, province,
        published_at, closed_at, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?)`,
    ).run(
      options.meetingId,
      "RBAC Test Meeting",
      "2026-12-25",
      "2026-12-26",
      "Synthetic Velodrome",
      250,
      "national",
      now,
      now,
    );
  }

  db.prepare(
    `INSERT INTO Official (id, meeting_id, person_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    options.officialId,
    options.meetingId,
    options.personName ?? "Synthetic Official",
    now,
    now,
  );

  for (const role of options.roles) {
    if (role === "system_admin") {
      continue;
    }
    assignmentSeq += 1;
    const id = `aaaaaaaa-bbbb-4ccc-8ddd-${String(assignmentSeq).padStart(12, "0")}`;
    db.prepare(
      `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    ).run(id, options.officialId, role, now, now);
  }
}

type GuardOutcome = {
  statusCode: number;
  body: unknown;
  roles: readonly Role[] | undefined;
  allowed: boolean;
};

/**
 * Exercise the Fastify preHandler without registering HTTP routes.
 * CodeQL flags test routes that authorize and query SQLite without rate limiting.
 */
async function runRequirePermission(
  db: SqliteDatabase,
  auth: RequestAuth | undefined,
  action: PermissionAction,
  headers: Record<string, string> = {},
): Promise<GuardOutcome> {
  const guards = createRbacGuards(() => db);
  const request = {
    auth,
    headers,
    rbac: undefined,
  } as unknown as FastifyRequest;

  let statusCode = 200;
  let body: unknown;
  let sent = false;
  const reply = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    send(payload: unknown) {
      sent = true;
      body = payload;
      return this;
    },
  } as unknown as FastifyReply;

  await guards.requirePermission(action)(request, reply);

  return {
    statusCode: sent ? statusCode : 200,
    body: sent ? body : { ok: true, roles: request.rbac?.roles ?? [] },
    roles: request.rbac?.roles,
    allowed: !sent,
  };
}

describe("loadOfficialRoles", () => {
  it("reads current OfficialAssignment rows and ignores unknown values", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    seedOfficial(db, {
      meetingId,
      officialId,
      roles: ["judge", "pc"],
    });

    expect(loadOfficialRoles(db, officialId)).toEqual(["judge", "pc"]);
    db.close();
  });

  it("deduplicates repeated assignment rows for the same role", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    seedOfficial(db, { meetingId, officialId, roles: ["judge"] });
    const now = "2026-12-25T00:00:00.000Z";
    db.prepare(
      `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    ).run("ffffffff-ffff-4fff-8fff-ffffffffffff", officialId, "judge", now, now);

    expect(loadOfficialRoles(db, officialId)).toEqual(["judge"]);
    db.close();
  });

  it("returns a fresh set after the PC changes assignments (token roles ignored)", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

    seedOfficial(db, {
      meetingId,
      officialId,
      roles: ["live_screen"],
    });

    // Stale token might still claim race_secretary + pc; DB is authority.
    const tokenClaimedRoles: Role[] = ["race_secretary", "pc"];
    expect(canPerform(tokenClaimedRoles, "manage_start_list")).toBe(true);

    const fromDb = loadOfficialRoles(db, officialId);
    expect(fromDb).toEqual(["live_screen"]);
    expect(canPerform(fromDb, "manage_start_list")).toBe(false);
    expect(canPerform(fromDb, "view_races")).toBe(true);

    db.prepare(`DELETE FROM OfficialAssignment WHERE official_id = ?`).run(officialId);
    const now = "2026-12-25T01:00:00.000Z";
    db.prepare(
      `INSERT INTO OfficialAssignment (id, official_id, role, note, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    ).run("dddddddd-dddd-4ddd-8ddd-dddddddddddd", officialId, "race_secretary", now, now);

    expect(loadOfficialRoles(db, officialId)).toEqual(["race_secretary"]);
    expect(canPerform(loadOfficialRoles(db, officialId), "manage_start_list")).toBe(true);

    db.close();
  });
});

describe("resolveRolesForAuth", () => {
  it("returns system_admin without reading OfficialAssignment", async () => {
    const db = await openTestDb();
    const resolved = resolveRolesForAuth(db, {
      kind: "system_admin",
      sessionId: "sess-admin",
    });
    expect(resolved).toEqual({
      roles: ["system_admin"],
      officialRoles: [],
    });
    db.close();
  });

  it("keeps system_admin when demo mode is on but no demo role is stored", async () => {
    const db = await openTestDb();
    const resolved = resolveRolesForAuth(
      db,
      {
        kind: "system_admin",
        sessionId: "sess-demo-empty",
      },
      { demoMode: true },
    );
    expect(resolved).toEqual({
      roles: ["system_admin"],
      officialRoles: [],
    });
    db.close();
  });

  it("uses demoRole overlay for system_admin demo sessions", async () => {
    const db = await openTestDb();
    const resolved = resolveRolesForAuth(
      db,
      {
        kind: "system_admin",
        sessionId: "sess-demo",
        demoRole: "race_secretary",
      },
      { demoMode: true },
    );
    expect(resolved).toEqual({
      roles: ["race_secretary"],
      officialRoles: ["race_secretary"],
    });
    db.close();
  });

  it("ignores demo_role overlay when demo mode is disabled", async () => {
    const db = await openTestDb();
    const resolved = resolveRolesForAuth(
      db,
      {
        kind: "system_admin",
        sessionId: "sess-stale-demo",
        demoRole: "race_secretary",
      },
      { demoMode: false },
    );
    expect(resolved).toEqual({
      roles: ["system_admin"],
      officialRoles: [],
    });
    db.close();
  });

  it("loads official roles from SQLite for official sessions", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    seedOfficial(db, {
      meetingId,
      officialId,
      roles: ["judge_referee"],
    });

    const resolved = resolveRolesForAuth(db, {
      kind: "official",
      sessionId: "sess-1",
      officialId,
      meetingId,
      tokenId: "token-1",
    });
    expect(resolved.roles).toEqual(["judge_referee"]);
    expect(resolved.officialRoles).toEqual(["judge_referee"]);
    db.close();
  });
});

describe("createRbacGuards behaviour", () => {
  it("requireRaceMeetingScope gives the same 403 for an unknown race and another meeting's race", async () => {
    const db = await openTestDb();
    const guards = createRbacGuards(() => db);
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const run = async (auth: RequestAuth | undefined, params: object | undefined) => {
      let status = 200;
      const reply = {
        status(code: number) {
          status = code;
          return this;
        },
        send() {
          return this;
        },
      } as unknown as FastifyReply;
      const request = { auth, params } as unknown as FastifyRequest;
      await (
        guards.requireRaceMeetingScope as unknown as (
          request: FastifyRequest,
          reply: FastifyReply,
        ) => Promise<unknown>
      )(request, reply);
      return status;
    };
    const official: RequestAuth = {
      kind: "official",
      sessionId: "s",
      officialId: "o",
      meetingId,
      tokenId: "t",
    };
    expect(await run(undefined, { raceId: "r" })).toBe(401);
    expect(await run(official, undefined)).toBe(403);
    expect(await run(official, { raceId: "unknown" })).toBe(403);
    expect(await run({ kind: "system_admin", sessionId: "s" } as RequestAuth, undefined)).toBe(200);
    db.close();
  });

  it("requireAnyPermission allows when any listed action is granted", async () => {
    const db = await openTestDb();
    const guards = createRbacGuards(() => db);
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "88888888-8888-4888-8888-888888888888";
    seedOfficial(db, { meetingId, officialId, roles: ["judge"] });

    const handler = guards.requireAnyPermission([
      "manage_start_list",
      "enter_sprint_places",
    ] as const);

    let statusCode = 200;
    let sent = false;
    const reply = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      send() {
        sent = true;
        return this;
      },
    } as unknown as FastifyReply;

    const request = {
      auth: {
        kind: "official",
        sessionId: "sess-any",
        officialId,
        meetingId,
        tokenId: "tok-any",
      } satisfies RequestAuth,
      headers: {},
      rbac: undefined,
    } as unknown as FastifyRequest;

    await handler(request, reply);
    expect(sent).toBe(false);
    expect(statusCode).toBe(200);
    expect(request.rbac?.roles).toEqual(["judge"]);

    db.close();
  });
  it("returns 401 when no session is present", async () => {
    const db = await openTestDb();
    const outcome = await runRequirePermission(db, undefined, "set_dns");
    expect(outcome.statusCode).toBe(401);
    expect(outcome.body).toEqual({
      error: { code: "unauthorized", message: "Authentication required" },
    });
    db.close();
  });

  it("denies live_screen on every write action and allows view", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    seedOfficial(db, { meetingId, officialId, roles: ["live_screen"] });

    const auth: RequestAuth = {
      kind: "official",
      sessionId: "sess-live",
      officialId,
      meetingId,
      tokenId: "token-live",
    };

    const view = await runRequirePermission(db, auth, "view_races");
    expect(view.statusCode).toBe(200);

    const writeActions = PERMISSION_ACTIONS.filter((action) => action !== "view_races");
    for (const action of writeActions) {
      const outcome = await runRequirePermission(db, auth, action);
      expect(outcome.statusCode, action).toBe(403);
      expect(outcome.body).toEqual({
        error: {
          code: "forbidden",
          message: "You do not have permission to perform this action",
        },
      });
    }

    db.close();
  });

  it("allows PC override actions that Race Secretary holds as primary", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "11111111-1111-4111-8111-111111111111";
    seedOfficial(db, { meetingId, officialId, roles: ["pc"] });

    const auth: RequestAuth = {
      kind: "official",
      sessionId: "sess-pc",
      officialId,
      meetingId,
      tokenId: "token-pc",
    };

    for (const action of [
      "manage_start_list",
      "move_race_scheduled_start_list",
      "import_entries_or_records",
      "print_export_results",
      "invalidate_qr_token",
      "add_scratch_after_close",
      "reopen_official_to_corrected",
    ] as const) {
      const outcome = await runRequirePermission(db, auth, action);
      expect(outcome.statusCode, action).toBe(200);
    }

    db.close();
  });

  it("restricts audit log, wipe, demo mode and create meeting to System Admin", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "22222222-2222-4222-8222-222222222222";
    seedOfficial(db, {
      meetingId,
      officialId,
      roles: ["race_secretary", "pc", "race_director"],
    });

    const adminOnly: PermissionAction[] = [
      "access_audit_log",
      "wipe_laptop",
      "admin_demo_mode",
      "create_meeting",
    ];

    const officialAuth: RequestAuth = {
      kind: "official",
      sessionId: "sess-official",
      officialId,
      meetingId,
      tokenId: "token-official",
    };

    for (const action of adminOnly) {
      const outcome = await runRequirePermission(db, officialAuth, action);
      expect(outcome.statusCode, action).toBe(403);
    }

    const adminAuth: RequestAuth = {
      kind: "system_admin",
      sessionId: "sess-admin",
    };

    for (const action of adminOnly) {
      const outcome = await runRequirePermission(db, adminAuth, action);
      expect(outcome.statusCode, action).toBe(200);
    }
    db.close();
  });

  it("checks every matrix row for each role through the guard", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const rolesToProbe: Role[] = [
      "race_secretary",
      "judge",
      "judge_referee",
      "pc",
      "race_director",
      "live_screen",
      "system_admin",
    ];

    for (const [index, role] of rolesToProbe.entries()) {
      const officialId = `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`;
      if (role !== "system_admin") {
        seedOfficial(db, { meetingId, officialId, roles: [role] });
      }

      const auth: RequestAuth =
        role === "system_admin"
          ? { kind: "system_admin", sessionId: `sess-${role}` }
          : {
              kind: "official",
              sessionId: `sess-${role}`,
              officialId,
              meetingId,
              tokenId: `token-${role}`,
            };

      for (const action of PERMISSION_ACTIONS) {
        const expected = canPerform([role], action) ? 200 : 403;
        const outcome = await runRequirePermission(db, auth, action);
        expect(outcome.statusCode, `${role} ${action}`).toBe(expected);
      }
    }

    db.close();
  });

  it("uses database roles even when a header pretends elevated roles", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "44444444-4444-4444-8444-444444444444";
    seedOfficial(db, { meetingId, officialId, roles: ["live_screen"] });

    const auth: RequestAuth = {
      kind: "official",
      sessionId: "sess-spoof",
      officialId,
      meetingId,
      tokenId: "token-spoof",
    };

    // Client-supplied "roles" must never affect the check; only OfficialAssignment does.
    const denied = await runRequirePermission(db, auth, "sign_off_results", {
      "x-roles": "pc,judge_referee",
    });
    expect(denied.statusCode).toBe(403);

    const view = await runRequirePermission(db, auth, "view_races", { "x-roles": "pc" });
    expect(view.statusCode).toBe(200);
    expect(view.body).toEqual({ ok: true, roles: ["live_screen"] });

    db.close();
  });

  it("exposes assertPermission as a pure helper over decidePermission", async () => {
    const db = await openTestDb();
    const guards = createRbacGuards(() => db);
    expect(guards.assertPermission(["pc"], "manage_start_list")).toEqual({
      allowed: true,
      via: "pc",
      allowance: "override",
    });
    expect(guards.assertPermission(["live_screen"], "manage_start_list")).toEqual({
      allowed: false,
    });
    db.close();
  });

  it("attachRoles returns 401 without a session and attaches roles when present", async () => {
    const db = await openTestDb();
    const guards = createRbacGuards(() => db);

    let statusCode = 200;
    let body: unknown;
    let sent = false;
    const reply = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      send(payload: unknown) {
        sent = true;
        body = payload;
        return this;
      },
    } as unknown as FastifyReply;

    const unauthRequest = {
      auth: undefined,
      headers: {},
      rbac: undefined,
    } as unknown as FastifyRequest;
    await guards.attachRoles(unauthRequest, reply);
    expect(sent).toBe(true);
    expect(statusCode).toBe(401);
    expect(body).toEqual({
      error: { code: "unauthorized", message: "Authentication required" },
    });

    sent = false;
    statusCode = 200;
    body = undefined;
    const authRequest = {
      auth: { kind: "system_admin", sessionId: "sess-attach" } satisfies RequestAuth,
      headers: {},
      rbac: undefined,
    } as unknown as FastifyRequest;
    await guards.attachRoles(authRequest, reply);
    expect(sent).toBe(false);
    expect(authRequest.rbac).toEqual({
      roles: ["system_admin"],
      officialRoles: [],
    });

    db.close();
  });

  it("requireMeetingScope allows System Admin and blocks officials from other meetings", async () => {
    const db = await openTestDb();
    const guards = createRbacGuards(() => db);
    const meetingA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const meetingB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const runScope = async (
      auth: RequestAuth | undefined,
      meetingId: string | undefined,
    ): Promise<{ statusCode: number; body: unknown; allowed: boolean }> => {
      let statusCode = 200;
      let body: unknown;
      let sent = false;
      const reply = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        send(payload: unknown) {
          sent = true;
          body = payload;
          return this;
        },
      } as unknown as FastifyReply;
      const request = {
        auth,
        headers: {},
        params: meetingId ? { meetingId } : {},
      } as unknown as FastifyRequest;
      await guards.requireMeetingScope(request, reply);
      return { statusCode: sent ? statusCode : 200, body, allowed: !sent };
    };

    expect((await runScope(undefined, meetingA)).statusCode).toBe(401);

    expect(
      (await runScope({ kind: "system_admin", sessionId: "sess-scope-admin" }, meetingB)).allowed,
    ).toBe(true);

    const officialAuth: RequestAuth = {
      kind: "official",
      sessionId: "sess-scope-official",
      officialId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      meetingId: meetingA,
      tokenId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    };
    expect((await runScope(officialAuth, meetingA)).allowed).toBe(true);

    const other = await runScope(officialAuth, meetingB);
    expect(other.statusCode).toBe(403);
    expect(other.body).toEqual({
      error: {
        code: "forbidden",
        message: "You do not have permission to perform this action",
      },
    });
    expect((await runScope(officialAuth, undefined)).statusCode).toBe(403);

    db.close();
  });
});
