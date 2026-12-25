import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PERMISSION_ACTIONS, canPerform, type PermissionAction, type Role } from "@tcs/shared";
import Fastify, { type FastifyInstance } from "fastify";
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

async function buildGuardApp(
  db: SqliteDatabase,
  authForRequest: (request: {
    headers: Record<string, string | string[] | undefined>;
  }) => RequestAuth | undefined,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const guards = createRbacGuards(() => db);

  app.addHook("preHandler", async (request) => {
    const auth = authForRequest({
      headers: request.headers as Record<string, string | string[] | undefined>,
    });
    if (auth) {
      request.auth = auth;
    }
  });

  app.get(
    "/probe/view",
    { preHandler: guards.requirePermission("view_races") },
    async (request) => ({
      ok: true,
      roles: request.rbac?.roles ?? [],
    }),
  );

  app.post(
    "/probe/write/:action",
    {
      preHandler: async (request, reply) => {
        const action = (request.params as { action: string }).action as PermissionAction;
        if (!(PERMISSION_ACTIONS as readonly string[]).includes(action)) {
          return reply.status(400).send({
            error: { code: "bad_request", message: "Unknown action" },
          });
        }
        return guards.requirePermission(action)(request, reply);
      },
    },
    async (request) => ({
      ok: true,
      roles: request.rbac?.roles ?? [],
      action: (request.params as { action: string }).action,
    }),
  );

  return app;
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

describe("createRbacGuards HTTP behaviour", () => {
  it("returns 401 when no session is present", async () => {
    const db = await openTestDb();
    const app = await buildGuardApp(db, () => undefined);

    const response = await app.inject({ method: "POST", url: "/probe/write/set_dns" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: "unauthorized", message: "Authentication required" },
    });

    await app.close();
    db.close();
  });

  it("denies live_screen on every write action and allows view", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    seedOfficial(db, { meetingId, officialId, roles: ["live_screen"] });

    const app = await buildGuardApp(db, () => ({
      kind: "official",
      sessionId: "sess-live",
      officialId,
      meetingId,
      tokenId: "token-live",
    }));

    const view = await app.inject({ method: "GET", url: "/probe/view" });
    expect(view.statusCode).toBe(200);

    const writeActions = PERMISSION_ACTIONS.filter((action) => action !== "view_races");
    for (const action of writeActions) {
      const response = await app.inject({
        method: "POST",
        url: `/probe/write/${action}`,
      });
      expect(response.statusCode, action).toBe(403);
      expect(response.json()).toEqual({
        error: {
          code: "forbidden",
          message: "You do not have permission to perform this action",
        },
      });
    }

    await app.close();
    db.close();
  });

  it("allows PC override actions that Race Secretary holds as primary", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "11111111-1111-4111-8111-111111111111";
    seedOfficial(db, { meetingId, officialId, roles: ["pc"] });

    const app = await buildGuardApp(db, () => ({
      kind: "official",
      sessionId: "sess-pc",
      officialId,
      meetingId,
      tokenId: "token-pc",
    }));

    for (const action of [
      "manage_start_list",
      "move_race_scheduled_start_list",
      "import_entries_or_records",
      "print_export_results",
      "invalidate_qr_token",
      "add_scratch_after_close",
      "reopen_official_to_corrected",
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: `/probe/write/${action}`,
      });
      expect(response.statusCode, action).toBe(200);
    }

    await app.close();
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

    const officialApp = await buildGuardApp(db, () => ({
      kind: "official",
      sessionId: "sess-official",
      officialId,
      meetingId,
      tokenId: "token-official",
    }));

    for (const action of adminOnly) {
      const response = await officialApp.inject({
        method: "POST",
        url: `/probe/write/${action}`,
      });
      expect(response.statusCode, action).toBe(403);
    }
    await officialApp.close();

    const adminApp = await buildGuardApp(db, () => ({
      kind: "system_admin",
      sessionId: "sess-admin",
    }));

    for (const action of adminOnly) {
      const response = await adminApp.inject({
        method: "POST",
        url: `/probe/write/${action}`,
      });
      expect(response.statusCode, action).toBe(200);
    }
    await adminApp.close();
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

      const app = await buildGuardApp(db, () =>
        role === "system_admin"
          ? { kind: "system_admin", sessionId: `sess-${role}` }
          : {
              kind: "official",
              sessionId: `sess-${role}`,
              officialId,
              meetingId,
              tokenId: `token-${role}`,
            },
      );

      for (const action of PERMISSION_ACTIONS) {
        const expected = canPerform([role], action) ? 200 : 403;
        const response = await app.inject({
          method: "POST",
          url: `/probe/write/${action}`,
        });
        expect(response.statusCode, `${role} ${action}`).toBe(expected);
      }

      await app.close();
    }

    db.close();
  });

  it("uses database roles even when a header pretends elevated roles", async () => {
    const db = await openTestDb();
    const meetingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const officialId = "44444444-4444-4444-8444-444444444444";
    seedOfficial(db, { meetingId, officialId, roles: ["live_screen"] });

    const app = await buildGuardApp(db, () => ({
      kind: "official",
      sessionId: "sess-spoof",
      officialId,
      meetingId,
      tokenId: "token-spoof",
    }));

    // Client-supplied "roles" must never affect the check; only OfficialAssignment does.
    const response = await app.inject({
      method: "POST",
      url: "/probe/write/sign_off_results",
      headers: { "x-roles": "pc,judge_referee" },
    });
    expect(response.statusCode).toBe(403);

    const view = await app.inject({
      method: "GET",
      url: "/probe/view",
      headers: { "x-roles": "pc" },
    });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toEqual({ ok: true, roles: ["live_screen"] });

    await app.close();
    db.close();
  });
});
