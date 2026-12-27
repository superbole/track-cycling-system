import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BLOCK_TITLE_MEN_1500M } from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { initDatabase, resolveDataPaths } from "../db/index.js";
import { validateRecordsImport } from "./import.js";
import { parseRecordsFile } from "./workbook.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("validateRecordsImport", () => {
  it("validates synthetic men CSV against an empty meeting", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "tcs-records-unit-"));
    tempDirs.push(root);
    const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
    const { db } = await initDatabase({
      paths,
      env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: "unit-secret" },
    });
    const csv = [
      [BLOCK_TITLE_MEN_1500M],
      ["Category", "Time", "Competitor", "Province", "Location", "Date"],
      ["Elite", "1:40.00", "Rider A. Sample", "WC", "Venue", "2020-01-01"],
    ]
      .map((row) => row.join(","))
      .join("\n");
    const buffer = Buffer.from(csv, "utf8");
    const parsedFile = await parseRecordsFile({
      fileName: "men.csv",
      buffer,
      csvSheetGender: "M",
    });
    expect(parsedFile.errors).toEqual([]);

    const result = await validateRecordsImport(db, {
      meetingId: "meeting-1",
      fileName: "men.csv",
      fileBase64: Buffer.from(csv, "utf8").toString("base64"),
      scope: "national",
      csvSheetGender: "M",
    });
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.recordCount).toBe(1);
    db.close();
  });
});
