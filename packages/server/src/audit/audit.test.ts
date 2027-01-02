import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  AuditListResponseSchema,
  OFFICIAL_ROLES,
  type OfficialRole,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { RequestAuth } from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { listAuditEntries, writeAuditEntry } from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-audit-"));
  tempDirs.push(dir);
  return dir;
}

async function openTestDb(): Promise<SqliteDatabase> {
  const root = makeTempDir();
  const { db } = await initDatabase({
    paths: resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" }),
  });
  return db;
}

function adminAuth(): RequestAuth {
  return {
    kind: "system_admin",
    sessionId: "77777777-7777-4777-8777-777777777777",
  };
}

function officialAuth(role: OfficialRole): RequestAuth {
  return {
    kind: "official",
    sessionId: `sess-${role}`,
    officialId: "22222222-2222-4222-8222-222222222222",
    meetingId: "11111111-1111-4111-8111-111111111111",
    tokenId: "33333333-3333-4333-8333-333333333333",
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("writeAuditEntry", () => {
  it("stores time, actor, action, entity, before/after and reason", async () => {
    const db = await openTestDb();
    try {
      const written = writeAuditEntry(db, {
        at: "2026-12-25T10:00:00.000Z",
        meetingId: "11111111-1111-4111-8111-111111111111",
        raceId: "88888888-8888-4888-8888-888888888888",
        actor: {
          tokenId: "33333333-3333-4333-8333-333333333333",
          role: "judge",
          name: "Synthetic Official",
        },
        action: "sprint.update",
        entity: "sprint",
        entityId: "sprint-1",
        before: { places: [1, 2, 3] },
        after: { places: [2, 1, 3] },
        reason: "Photo finish correction",
      });

      expect(written.id).toBe(1);
      expect(written.at).toBe("2026-12-25T10:00:00.000Z");

      const listed = listAuditEntries(db);
      expect(listed.total).toBe(1);
      expect(listed.entries[0]).toEqual({
        id: 1,
        at: "2026-12-25T10:00:00.000Z",
        meetingId: "11111111-1111-4111-8111-111111111111",
        raceId: "88888888-8888-4888-8888-888888888888",
        actorTokenId: "33333333-3333-4333-8333-333333333333",
        actorRole: "judge",
        actorName: "Synthetic Official",
        action: "sprint.update",
        entity: "sprint",
        entityId: "sprint-1",
        before: { places: [1, 2, 3] },
        after: { places: [2, 1, 3] },
        reason: "Photo finish correction",
      });
    } finally {
      db.close();
    }
  });

  it("rolls back with the surrounding transaction", async () => {
    const db = await openTestDb();
    try {
      const boom = db.transaction(() => {
        writeAuditEntry(db, {
          actor: { role: "system_admin" },
          action: "meeting.create",
          entity: "meeting",
          entityId: "meeting-1",
          after: { name: "Pilot Meeting" },
        });
        throw new Error("abort");
      });

      expect(() => boom()).toThrow("abort");
      expect(listAuditEntries(db).total).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("listAuditEntries filters and clamps", () => {
  it("applies each filter field and clamps limit/offset extremes", async () => {
    const db = await openTestDb();
    try {
      writeAuditEntry(db, {
        at: "2026-12-25T08:00:00.000Z",
        meetingId: "11111111-1111-4111-8111-111111111111",
        raceId: "race-a",
        actor: { tokenId: "token-a", role: "judge", name: "Synthetic Judge" },
        action: "sprint.update",
        entity: "sprint",
        entityId: "sprint-1",
        before: { places: [1] },
        after: { places: [2] },
      });
      writeAuditEntry(db, {
        at: "2026-12-25T09:00:00.000Z",
        meetingId: "22222222-2222-4222-8222-222222222222",
        raceId: "race-b",
        actor: { role: "system_admin" },
        action: "meeting.create",
        entity: "meeting",
        entityId: "meeting-2",
      });
      // Invalid JSON in before/after is returned as the raw string.
      db.prepare(
        `INSERT INTO AuditLog (
          at, meeting_id, race_id, actor_token_id, actor_role, actor_name,
          action, entity, entity_id, before, after, reason
        ) VALUES (?, ?, NULL, NULL, 'pc', NULL, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        "2026-12-25T09:30:00.000Z",
        "11111111-1111-4111-8111-111111111111",
        "race.reopen",
        "race",
        "race-a",
        "{not-json",
        "{also-bad",
      );

      const byMeeting = listAuditEntries(db, {
        meetingId: "11111111-1111-4111-8111-111111111111",
      });
      expect(byMeeting.total).toBe(2);

      const byRace = listAuditEntries(db, { raceId: "race-b" });
      expect(byRace.total).toBe(1);
      expect(byRace.entries[0]?.entityId).toBe("meeting-2");

      const byEntity = listAuditEntries(db, { entity: "sprint", entityId: "sprint-1" });
      expect(byEntity.total).toBe(1);
      expect(byEntity.entries[0]?.action).toBe("sprint.update");

      const byActor = listAuditEntries(db, { actorRole: "pc" });
      expect(byActor.total).toBe(1);
      expect(byActor.entries[0]?.before).toBe("{not-json");
      expect(byActor.entries[0]?.after).toBe("{also-bad");

      const clampedLow = listAuditEntries(db, { limit: 0, offset: -5 });
      expect(clampedLow.entries.length).toBe(1);

      const clampedHigh = listAuditEntries(db, { limit: 999, offset: 1 });
      expect(clampedHigh.entries.length).toBe(2);

      const defaults = listAuditEntries(db, {
        limit: Number.NaN,
        offset: Number.POSITIVE_INFINITY,
      });
      expect(defaults.total).toBe(3);
      expect(defaults.entries.length).toBe(3);
    } finally {
      db.close();
    }
  });
});

describe("AuditLog append-only", () => {
  it("rejects UPDATE and DELETE at the database layer", async () => {
    const db = await openTestDb();
    try {
      writeAuditEntry(db, {
        actor: { role: "system_admin" },
        action: "token.revoke",
        entity: "qr_token",
        entityId: "33333333-3333-4333-8333-333333333333",
        reason: "Lost phone",
      });

      expect(() => db.prepare(`UPDATE AuditLog SET reason = 'tamper' WHERE id = 1`).run()).toThrow(
        /append-only/i,
      );
      expect(() => db.prepare(`DELETE FROM AuditLog WHERE id = 1`).run()).toThrow(/append-only/i);

      expect(listAuditEntries(db).total).toBe(1);
      expect(listAuditEntries(db).entries[0]?.reason).toBe("Lost phone");
    } finally {
      db.close();
    }
  });

  it("exposes no application helper that updates or deletes audit rows", async () => {
    const auditModule = await import("./index.js");
    const exportedNames = Object.keys(auditModule);
    expect(exportedNames).not.toContain("updateAuditEntry");
    expect(exportedNames).not.toContain("deleteAuditEntry");
    expect(exportedNames).toContain("writeAuditEntry");
    expect(exportedNames).toContain("listAuditEntries");
  });

  // The database triggers are the real guarantee; this catches a mistake before it ships (#111).
  // The laptop wipe (db/wipe.ts) drops and rebuilds every table, so it holds no such statement.
  const CHANGES_AUDIT_ROWS =
    /\b(?:UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM|REPLACE\s+INTO|INSERT\s+OR\s+REPLACE\s+INTO|ALTER\s+TABLE|DROP\s+TABLE(?:\s+IF\s+EXISTS)?)\s+["'`[]?AuditLog\b/i;

  it("has no SQL in the source or migrations that changes or deletes audit rows", () => {
    const serverRoot = path.resolve(import.meta.dirname, "../..");
    const files = ["src", "migrations"].flatMap((folder) =>
      readdirSync(path.join(serverRoot, folder), { recursive: true, encoding: "utf8" })
        .filter((name) => /\.(ts|sql)$/.test(name) && !name.endsWith(".test.ts"))
        .map((name) => path.join(serverRoot, folder, name)),
    );
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((file) => file.endsWith(path.join("db", "wipe.ts")))).toBe(true);
    const offenders = files.filter((file) => CHANGES_AUDIT_ROWS.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it.each([
    "UPDATE AuditLog SET reason = 'x'",
    "delete from\n  AuditLog WHERE id = 1",
    'DELETE FROM "AuditLog"',
    "INSERT OR REPLACE INTO AuditLog VALUES (1)",
    "ALTER TABLE AuditLog RENAME TO Old",
    "DROP TABLE IF EXISTS AuditLog",
  ])("the check recognises %s", (sql) => {
    expect(CHANGES_AUDIT_ROWS.test(sql)).toBe(true);
    expect(CHANGES_AUDIT_ROWS.test("CREATE TRIGGER x BEFORE UPDATE ON AuditLog")).toBe(false);
  });
});

describe("GET /api/v1/admin/audit", () => {
  async function buildWithAuth(
    db: SqliteDatabase,
    resolveAuth: () => RequestAuth | null,
  ): Promise<FastifyInstance> {
    return buildApp({ db, resolveAuth });
  }

  it("returns 401 when unauthenticated", async () => {
    const db = await openTestDb();
    const app = await buildWithAuth(db, () => null);
    try {
      const response = await app.inject({ method: "GET", url: "/api/v1/admin/audit" });
      expect(response.statusCode).toBe(401);
      expect(ApiErrorResponseSchema.parse(response.json())).toEqual({
        error: { code: "unauthorized", message: "Authentication required" },
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 for every official role", async () => {
    const db = await openTestDb();
    try {
      for (const role of OFFICIAL_ROLES) {
        const app = await buildWithAuth(db, () => officialAuth(role));
        try {
          const response = await app.inject({ method: "GET", url: "/api/v1/admin/audit" });
          expect(response.statusCode).toBe(403);
          expect(ApiErrorResponseSchema.parse(response.json())).toEqual({
            error: { code: "forbidden", message: "System Admin access required" },
          });
        } finally {
          await app.close();
        }
      }
    } finally {
      db.close();
    }
  });

  it("returns entries for System Admin, including filters", async () => {
    const db = await openTestDb();
    writeAuditEntry(db, {
      at: "2026-12-25T09:00:00.000Z",
      meetingId: "11111111-1111-4111-8111-111111111111",
      actor: { role: "system_admin" },
      action: "meeting.create",
      entity: "meeting",
      entityId: "11111111-1111-4111-8111-111111111111",
      after: { name: "Pilot Meeting" },
    });
    writeAuditEntry(db, {
      at: "2026-12-25T10:00:00.000Z",
      meetingId: "11111111-1111-4111-8111-111111111111",
      raceId: "race-1",
      actor: {
        tokenId: "33333333-3333-4333-8333-333333333333",
        role: "pc",
        name: "Synthetic PC",
      },
      action: "race.reopen",
      entity: "race",
      entityId: "race-1",
      reason: "Timing dispute",
    });

    const app = await buildWithAuth(db, () => adminAuth());
    try {
      const all = await app.inject({ method: "GET", url: "/api/v1/admin/audit" });
      expect(all.statusCode).toBe(200);
      const allBody = AuditListResponseSchema.parse(all.json());
      expect(allBody.total).toBe(2);
      expect(allBody.entries).toHaveLength(2);
      expect(allBody.entries[0]?.action).toBe("race.reopen");
      expect(allBody.entries[0]?.before).toBeNull();
      expect(allBody.entries[1]?.after).toEqual({ name: "Pilot Meeting" });

      const filtered = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit?action=meeting.create&limit=10",
      });
      expect(filtered.statusCode).toBe(200);
      const filteredBody = AuditListResponseSchema.parse(filtered.json());
      expect(filteredBody.total).toBe(1);
      expect(filteredBody.entries[0]?.action).toBe("meeting.create");

      const multi = await app.inject({
        method: "GET",
        url:
          "/api/v1/admin/audit?meeting_id=11111111-1111-4111-8111-111111111111" +
          "&race_id=race-1&entity=race&entity_id=race-1&actor_role=pc&offset=0&limit=5",
      });
      expect(multi.statusCode).toBe(200);
      const multiBody = AuditListResponseSchema.parse(multi.json());
      expect(multiBody.total).toBe(1);
      expect(multiBody.entries[0]?.action).toBe("race.reopen");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 400 for malformed limit, offset, from and to", async () => {
    const db = await openTestDb();
    const app = await buildWithAuth(db, () => adminAuth());
    try {
      const cases = [
        "/api/v1/admin/audit?limit=abc",
        "/api/v1/admin/audit?limit=0",
        "/api/v1/admin/audit?limit=501",
        "/api/v1/admin/audit?offset=-1",
        "/api/v1/admin/audit?offset=nope",
        "/api/v1/admin/audit?from=2026-12-25",
        "/api/v1/admin/audit?to=2026-12-25T10:00:00+02:00",
        "/api/v1/admin/audit?from=not-a-date",
      ];

      for (const url of cases) {
        const response = await app.inject({ method: "GET", url });
        expect(response.statusCode, url).toBe(400);
        expect(ApiErrorResponseSchema.parse(response.json()).error.code, url).toBe("bad_request");
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("accepts UTC ISO from/to bounds", async () => {
    const db = await openTestDb();
    writeAuditEntry(db, {
      at: "2026-12-25T09:00:00.000Z",
      actor: { role: "system_admin" },
      action: "meeting.create",
      entity: "meeting",
      entityId: "meeting-1",
    });
    writeAuditEntry(db, {
      at: "2026-12-25T11:00:00.000Z",
      actor: { role: "system_admin" },
      action: "token.revoke",
      entity: "qr_token",
      entityId: "token-1",
    });

    const app = await buildWithAuth(db, () => adminAuth());
    try {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/admin/audit?from=2026-12-25T10:00:00.000Z&to=2026-12-25T12:00:00.000Z",
      });
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.total).toBe(1);
      expect(body.entries[0]?.action).toBe("token.revoke");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rate-limits the System Admin audit endpoint", async () => {
    const db = await openTestDb();
    const app = await buildWithAuth(db, () => adminAuth());
    try {
      let limited = false;
      for (let i = 0; i < 121; i += 1) {
        const response = await app.inject({ method: "GET", url: "/api/v1/admin/audit" });
        if (response.statusCode === 429) {
          limited = true;
          break;
        }
        expect(response.statusCode).toBe(200);
      }
      expect(limited).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });
});
