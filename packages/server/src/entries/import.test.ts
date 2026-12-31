import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeeting } from "../auth/meetings.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { buildExistingRaceNumberSet } from "./import.js";
import { createEntry } from "./store.js";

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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-entries-import-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "import-secret" },
  });
  return db;
}

describe("buildExistingRaceNumberSet", () => {
  it("normalises stored race numbers so a legacy leading-zero row matches an imported 1", async () => {
    const db = await openTestDb();
    try {
      const meeting = createMeeting(db, {
        name: "Import Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      // Written directly to the store to model a legacy row saved as "01".
      createEntry(db, meeting, {
        raceNumber: "01",
        firstName: "Alex",
        lastName: "Sample",
        gender: "M",
        categoryId: "elite-men",
        events: ["scratch"],
      });
      createEntry(db, meeting, {
        raceNumber: "12",
        firstName: "Sam",
        lastName: "Other",
        gender: "M",
        categoryId: "elite-men",
        events: ["scratch"],
      });

      const numbers = buildExistingRaceNumberSet(db, meeting.id);
      expect(numbers.has("1")).toBe(true);
      expect(numbers.has("01")).toBe(false);
      expect(numbers.has("12")).toBe(true);
    } finally {
      db.close();
    }
  });
});
