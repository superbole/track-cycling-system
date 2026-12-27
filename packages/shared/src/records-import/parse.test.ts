import { describe, expect, it } from "vitest";
import {
  BLOCK_TITLE_MEN_1500M,
  BLOCK_TITLE_WOMEN_1500M,
  RECORDS_SHEET_MEN,
  RECORDS_SHEET_WOMEN,
} from "./constants.js";
import { normalizeRecordCategory } from "./category.js";
import { parseRecordTime } from "./time.js";
import { mergeRecordsParseResults, parse1500mBlockFromRows } from "./parse-rows.js";
import { parseRecordsCsvSheet } from "./csv.js";

function syntheticMenRows(): string[][] {
  return [
    ["Men's Hour"],
    ["Category", "Distance", "Competitor"],
    ["Elite", "50km", "R. Sample"],
    [BLOCK_TITLE_MEN_1500M],
    ["Category", "Time", "Competitor", "Province", "Location", "Date", "Column1"],
    ["U/13", "1:33.44", "Youth A. Sample", "WC", "Velodrome A", "2020-01-15", "note"],
    ["Elite", "02:12.2", "Pro B. Sample", "GP", "Velodrome B", "2019-06-01", ""],
    ["30-34", "2:07.079", "Master C. Sample", "KZN", "Velodrome C", "2018-03-20", ""],
    ["Junior", "-", "No Record", "", "", "", ""],
    ["", "", "", "", "", ""],
    ["Men's Scratch (Rolling Start)"],
    ["Category", "Time", "Competitor", "Province", "Location", "Date"],
  ];
}

describe("normalizeRecordCategory", () => {
  it("normalises U/13 and case", () => {
    expect(normalizeRecordCategory("U/13")).toBe("U13");
    expect(normalizeRecordCategory(" elite ")).toBe("Elite");
  });
});

describe("parseRecordTime", () => {
  it("handles clock and empty formats from SPEC.md 7.2", () => {
    expect(parseRecordTime("1:33.44")).toMatchObject({ kind: "time", timeMs: 93_440 });
    expect(parseRecordTime("02:12.2")).toMatchObject({ kind: "time", timeMs: 132_200 });
    expect(parseRecordTime("2:07.079")).toMatchObject({ kind: "time", timeMs: 127_079 });
    expect(parseRecordTime("-")).toEqual({ kind: "empty" });
    expect(parseRecordTime(93.44)).toMatchObject({ kind: "time" });
  });
});

describe("parse1500mBlockFromRows", () => {
  it("reads only the 1500m block with synthetic fixture rows", () => {
    const men = parse1500mBlockFromRows({
      sheetName: RECORDS_SHEET_MEN,
      rows: syntheticMenRows(),
      blockTitle: BLOCK_TITLE_MEN_1500M,
      gender: "M",
    });
    expect(men.valid).toBe(true);
    expect(men.records).toHaveLength(3);
    expect(men.records[0]?.recordCategory).toBe("U13");
    expect(men.records[1]?.timeMs).toBe(132_200);
    expect(men.records[2]?.recordCategory).toBe("30-34");
  });

  it("parses CSV sheet layout the same way", () => {
    const csv = syntheticMenRows()
      .map((row) => row.map((c) => `"${c}"`).join(","))
      .join("\n");
    const parsed = parseRecordsCsvSheet({
      sheetName: RECORDS_SHEET_MEN,
      csvText: csv,
      blockTitle: BLOCK_TITLE_MEN_1500M,
      gender: "M",
    });
    expect(parsed.valid).toBe(true);
    expect(parsed.records).toHaveLength(3);
  });

  it("merges men and women parses", () => {
    const womenRows = [
      [BLOCK_TITLE_WOMEN_1500M],
      ["Category", "Time", "Competitor", "Province", "Location", "Date"],
      ["Open Masters", "1:45.00", "Master W. Sample", "WC", "Venue", "2021-01-01"],
    ];
    const men = parse1500mBlockFromRows({
      sheetName: RECORDS_SHEET_MEN,
      rows: syntheticMenRows(),
      blockTitle: BLOCK_TITLE_MEN_1500M,
      gender: "M",
    });
    const women = parse1500mBlockFromRows({
      sheetName: RECORDS_SHEET_WOMEN,
      rows: womenRows,
      blockTitle: BLOCK_TITLE_WOMEN_1500M,
      gender: "W",
    });
    const merged = mergeRecordsParseResults([men, women]);
    expect(merged.valid).toBe(true);
    expect(merged.records).toHaveLength(4);
    expect(merged.recordCategories).toContain("Open Masters");
  });
});
