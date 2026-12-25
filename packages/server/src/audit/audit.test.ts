import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { OFFICIAL_ROLES, type OfficialRole } from "@tcs/shared";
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
      expect(response.json()).toEqual({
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
          expect(response.json()).toEqual({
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
      const allBody = all.json();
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
      const filteredBody = filtered.json();
      expect(filteredBody.total).toBe(1);
      expect(filteredBody.entries[0]?.action).toBe("meeting.create");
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
        expect(response.json().error.code, url).toBe("bad_request");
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
