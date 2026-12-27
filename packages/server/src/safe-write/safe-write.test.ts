import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
import { createMeeting, createSystemAdminSession } from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { utcNowIso } from "../db/time.js";
import {
  executeIdempotentWrite,
  executeVersionedWrite,
  findIdempotencyRecord,
  insertIdempotencyRecord,
  purgeExpiredIdempotencyKeys,
} from "./index.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function openTestDb(): Promise<SqliteDatabase> {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-safe-write-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local" },
  });
  return db;
}

describe("purgeExpiredIdempotencyKeys", () => {
  it("removes keys older than 24 hours and keeps fresher ones", async () => {
    const db = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      const now = new Date("2026-12-26T12:00:00.000Z");
      const fresh = utcNowIso(new Date(now.getTime() - 60 * 60 * 1000));
      const stale = utcNowIso(new Date(now.getTime() - 25 * 60 * 60 * 1000));

      insertIdempotencyRecord(db, {
        sessionId: session.id,
        key: "fresh-key",
        requestHash: "abc",
        responseStatus: 200,
        responseBody: { ok: true },
        createdAt: fresh,
      });
      insertIdempotencyRecord(db, {
        sessionId: session.id,
        key: "stale-key",
        requestHash: "def",
        responseStatus: 200,
        responseBody: { ok: true },
        createdAt: stale,
      });

      expect(purgeExpiredIdempotencyKeys(db, { now })).toBe(1);
      expect(findIdempotencyRecord(db, session.id, "fresh-key")).toBeTruthy();
      expect(findIdempotencyRecord(db, session.id, "stale-key")).toBeUndefined();
    } finally {
      db.close();
    }
  });
});

describe("executeVersionedWrite transactions", () => {
  it("rolls back mutation, audit and idempotency when apply throws", async () => {
    const db = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      const meeting = createMeeting(db, {
        name: "Rollback Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });

      expect(() =>
        executeVersionedWrite({
          db,
          sessionId: session.id,
          idempotencyKey: "rollback-key",
          method: "PATCH",
          path: `/api/v1/meetings/${meeting.id}`,
          body: { name: "Nope" },
          expectedVersion: 0,
          loadCurrent: () => meeting,
          apply: () => {
            db.prepare(`UPDATE Meeting SET name = ? WHERE id = ?`).run("partial", meeting.id);
            throw new Error("boom");
          },
          buildAudit: () => ({
            meetingId: meeting.id,
            actor: { role: "system_admin" },
            action: "meeting.update",
            entity: "meeting",
            entityId: meeting.id,
          }),
        }),
      ).toThrow("boom");

      const row = db.prepare(`SELECT name FROM Meeting WHERE id = ?`).get(meeting.id) as {
        name: string;
      };
      expect(row.name).toBe("Rollback Meeting");
      expect(listAuditEntries(db, { action: "meeting.update" }).total).toBe(0);
      expect(findIdempotencyRecord(db, session.id, "rollback-key")).toBeUndefined();
    } finally {
      db.close();
    }
  });
});

describe("executeVersionedWrite idempotency key validation", () => {
  it("rejects invalid idempotency keys with bad_request", async () => {
    const db = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      const meeting = createMeeting(db, {
        name: "Key Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });

      const outcome = executeVersionedWrite({
        db,
        sessionId: session.id,
        idempotencyKey: "has space",
        method: "PATCH",
        path: `/api/v1/meetings/${meeting.id}`,
        body: { name: "Nope" },
        expectedVersion: 0,
        loadCurrent: () => meeting,
        apply: () => null,
        buildAudit: () => ({
          meetingId: meeting.id,
          actor: { role: "system_admin" },
          action: "meeting.update",
          entity: "meeting",
          entityId: meeting.id,
        }),
      });
      expect(outcome).toEqual({
        kind: "error",
        status: 400,
        code: "bad_request",
        message: "Idempotency-Key must be 1–128 printable ASCII characters without spaces",
      });
    } finally {
      db.close();
    }
  });
});

describe("executeIdempotentWrite idempotency key validation", () => {
  it("rejects invalid idempotency keys with bad_request", async () => {
    const db = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      const outcome = executeIdempotentWrite({
        db,
        sessionId: session.id,
        idempotencyKey: "bad key",
        method: "POST",
        path: "/api/v1/meetings/x/lap-events",
        body: { delta: 1 },
        apply: () => ({ id: "lap-1", delta: 1 }),
        buildAudit: () => ({
          action: "lap_event.create",
          entity: "lap_event",
          entityId: "lap-1",
          actor: { role: "system_admin" },
        }),
      });
      expect(outcome).toMatchObject({
        kind: "error",
        status: 400,
        code: "bad_request",
      });
    } finally {
      db.close();
    }
  });
});

describe("executeIdempotentWrite", () => {
  it("stores a successful unversioned write and replays it on retry", async () => {
    const db = await openTestDb();
    try {
      const session = createSystemAdminSession(db);
      const meeting = createMeeting(db, {
        name: "Lap Event Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      let applyCount = 0;

      const run = () =>
        executeIdempotentWrite({
          db,
          sessionId: session.id,
          idempotencyKey: "lap-key",
          method: "POST",
          path: `/api/v1/meetings/${meeting.id}/lap-events`,
          body: { delta: 1 },
          apply: () => {
            applyCount += 1;
            return { id: "lap-1", delta: 1 };
          },
          buildAudit: (after) => ({
            meetingId: meeting.id,
            actor: { role: "system_admin" },
            action: "lap_event.create",
            entity: "lap_event",
            entityId: after.id,
            after,
          }),
        });

      const first = run();
      expect(first).toEqual({ kind: "success", status: 200, body: { id: "lap-1", delta: 1 } });
      const retry = run();
      expect(retry.kind).toBe("replay");
      expect(retry).toMatchObject({ status: 200, body: { id: "lap-1", delta: 1 } });
      expect(applyCount).toBe(1);
      expect(listAuditEntries(db, { action: "lap_event.create" }).total).toBe(1);
    } finally {
      db.close();
    }
  });
});
