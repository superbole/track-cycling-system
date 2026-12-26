import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CANONICAL_CATEGORIES } from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createMeeting } from "../auth/meetings.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { createEntry, listCategories } from "./store.js";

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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-entries-store-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "store-secret" },
  });
  return db;
}

describe("entries store", () => {
  it("seeds every canonical category and U23 parent links", async () => {
    const db = await openTestDb();
    try {
      const categories = listCategories(db);
      expect(categories.map((category) => category.id).sort()).toEqual(
        [...CANONICAL_CATEGORIES.map((category) => category.id)].sort(),
      );
      expect(categories.find((category) => category.id === "u23-men")?.parentCategoryId).toBe(
        "elite-men",
      );
    } finally {
      db.close();
    }
  });

  it("enforces unique race numbers per meeting at the database layer", async () => {
    const db = await openTestDb();
    try {
      const meeting = createMeeting(db, {
        name: "Store Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      createEntry(db, meeting, {
        raceNumber: "7",
        firstName: "Alex",
        lastName: "Sample",
        gender: "M",
        categoryId: "elite-men",
        events: ["scratch"],
      });
      expect(() =>
        createEntry(db, meeting, {
          raceNumber: "7",
          firstName: "Sam",
          lastName: "Other",
          gender: "M",
          categoryId: "elite-men",
          events: ["scratch"],
        }),
      ).toThrow(/Race number is already used/);

      const tableSql = db
        .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'Entry'`)
        .get() as { sql: string };
      expect(tableSql.sql).toMatch(/UNIQUE \(meeting_id, race_number\)/);
    } finally {
      db.close();
    }
  });
});
