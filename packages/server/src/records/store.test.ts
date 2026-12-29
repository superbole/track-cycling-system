import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeeting } from "../auth/index.js";
import { initDatabase, resolveDataPaths } from "../db/index.js";
import {
  findLockedImportConflicts,
  findLockedImportUnchanged,
  lockAllMeetingRecords,
  replaceMeetingRecordsImport,
} from "./store.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function futureMeetingDates() {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

describe("locked import dry-run helpers", () => {
  it("reports unchanged locked rows when only holder or metadata differ", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "tcs-records-store-"));
    tempDirs.push(root);
    const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
    const { db } = await initDatabase({
      paths,
      env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "unit-secret" },
    });
    const meeting = createMeeting(db, {
      name: "Locked metadata",
      ...futureMeetingDates(),
      venue: "Track",
      trackLengthM: 250,
      level: "national",
    });
    replaceMeetingRecordsImport({
      db,
      meetingId: meeting.id,
      scope: "national",
      province: null,
      sourceFile: "seed.csv",
      records: [
        {
          gender: "M",
          recordCategory: "Elite",
          timeMs: 132_200,
          holderName: "Rider A. Sample",
          location: "Venue A",
          dateSet: "2020-01-01",
        },
      ],
    });
    lockAllMeetingRecords(db, meeting.id);

    const incoming = [
      {
        gender: "M" as const,
        recordCategory: "Elite",
        timeMs: 132_200,
        holderName: "Rider B. Sample",
        location: "Venue B",
        dateSet: "2021-02-02",
      },
    ];
    expect(findLockedImportConflicts(db, meeting.id, "national", null, incoming)).toEqual([]);
    const unchanged = findLockedImportUnchanged(db, meeting.id, "national", null, incoming);
    expect(unchanged).toHaveLength(1);
    expect(unchanged[0]?.recordCategory).toBe("Elite");

    const timeChange = [{ ...incoming[0]!, timeMs: 130_000 }];
    expect(findLockedImportConflicts(db, meeting.id, "national", null, timeChange)).toHaveLength(1);
    db.close();
  });
});
