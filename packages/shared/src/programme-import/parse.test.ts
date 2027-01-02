import { describe, expect, it } from "vitest";
import { CANONICAL_CATEGORIES, type CategoryResponse } from "../contracts/categories.js";
import { parseCsvRows } from "../entries-csv/rfc4180.js";
import { PROGRAMME_IMPORT_SAMPLE_CSV, generateRaceGroupName, parseProgrammeRows } from "./parse.js";

const categories = CANONICAL_CATEGORIES.map((c) => ({ ...c })) as unknown as CategoryResponse[];

const base = {
  dayCount: 1,
  categories,
  trackLengthM: 250,
  existingEventNos: new Set<number>(),
};
const HEADER = "event_no,discipline,group_name,categories,distance,unit,sprint_interval";

function parse(lines: string[], opts: Partial<typeof base> & { maxRows?: number } = {}) {
  return parseProgrammeRows(parseCsvRows([HEADER, ...lines].join("\n")), { ...base, ...opts });
}

describe("parseProgrammeRows", () => {
  it("reads an optional day within the meeting (#516)", () => {
    const withDay = (day: string, dayCount = 2) =>
      parseProgrammeRows(parseCsvRows(`${HEADER},day\n1,scratch,,Elite Men,10,km,,${day}`), {
        ...base,
        dayCount,
      });
    expect(withDay("2").inputs[0]?.day).toBe(2);
    expect(withDay("").inputs[0]?.day).toBeNull();
    for (const bad of ["3", "0", "x", "1.5"]) {
      const result = withDay(bad);
      expect(result.valid, bad).toBe(false);
      expect(result.errors.map((e) => e.column)).toEqual(["day"]);
    }
  });

  it("accepts the sample template and computes laps", () => {
    const result = parseProgrammeRows(parseCsvRows(PROGRAMME_IMPORT_SAMPLE_CSV), base);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.races).toHaveLength(4);
    expect(result.races[0]).toMatchObject({
      laps: 40,
      raceGroup: "Elite Men",
      raceGroupGenerated: true,
    });
    expect(result.races[2]).toMatchObject({
      categories: ["junior-men", "junior-women"],
      sprintIntervalLaps: 8,
      raceGroupGenerated: false,
    });
  });

  it("reports unknown category, bad unit and bad discipline per column", () => {
    const result = parse(["1,sprint,,Nope Men,10,furlongs,"]);
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => `${e.row}:${e.column}`)).toEqual([
      "2:discipline",
      "2:categories",
      "2:unit",
    ]);
  });

  it("flags duplicate event numbers in the file and against the programme", () => {
    const result = parse(
      [
        "1,scratch,,Elite Men,10,km,",
        "1,scratch,,Elite Women,10,km,",
        "2,scratch,,Elite Men,10,km,",
      ],
      {
        existingEventNos: new Set([2]),
      },
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      "Duplicate event number 1 (also on row 2)",
      "Event number 2 is already in the programme",
    ]);
  });

  it("rejects sprint interval on non-points and over-long intervals", () => {
    const result = parse(["1,scratch,,Elite Men,10,km,5", "2,points,,Elite Men,10,laps,20"]);
    expect(result.errors.map((e) => e.column)).toEqual(["sprint_interval", "sprint_interval"]);
  });

  it("requires columns and respects the row limit", () => {
    expect(parseProgrammeRows([["event_no"]], base).errors.length).toBe(4);
    const limited = parse(["1,scratch,,Elite Men,10,km,", "2,scratch,,Elite Men,10,km,"], {
      maxRows: 1,
    });
    expect(limited.valid).toBe(false);
    expect(limited.errors[0]?.message).toContain("limit");
  });

  it("skips blank rows and rejects shorter-than-one-lap distances", () => {
    const result = parse(["", "1,scratch,,Elite Men,100,m,"]);
    expect(result.errors[0]).toMatchObject({ row: 3, column: "distance" });
  });

  it("rejects a unit written inside the distance cell with a pointer to the unit column", () => {
    const result = parse(['1,scratch,,Elite Men,"10 km",km,']);
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ row: 2, column: "distance" });
    expect(result.errors[0]?.message).toContain("unit column");
    expect(parse(['1,scratch,,Elite Men,"10km",,']).errors.map((e) => e.column)).toEqual([
      "distance",
      "unit",
    ]);
  });

  it("reads text distances with a thousands separator as the shown value", () => {
    const result = parse([
      '1,1500m,,Elite Men,"1,500",m,',
      '2,scratch,,Elite Women,"1 500",m,',
      '3,scratch,,Junior Men,"1 500",m,',
      '4,scratch,,Junior Women,"12,500",m,',
    ]);
    expect(result.errors).toEqual([]);
    expect(result.races.map((r) => [r.distanceValue, r.laps])).toEqual([
      [1500, 6],
      [1500, 6],
      [1500, 6],
      [12500, 50],
    ]);
  });

  it("documents the ambiguity: 1,500 is 1500 and 1.500 is 1.5, never the other way round", () => {
    const result = parse(['1,scratch,,Elite Men,"1,500",m,', '2,scratch,,Elite Women,"1.500",km,']);
    expect(result.errors).toEqual([]);
    expect(result.races.map((r) => r.distanceValue)).toEqual([1500, 1.5]);
  });

  it("still reads a decimal comma as a decimal", () => {
    const result = parse(['1,scratch,,Elite Men,"2,5",km,', "2,scratch,,Elite Women,2.5,km,"]);
    expect(result.errors).toEqual([]);
    expect(result.races.map((r) => r.distanceValue)).toEqual([2.5, 2.5]);
    expect(result.races.map((r) => r.laps)).toEqual([10, 10]);
  });

  it("generates a group name from several categories, accepts ids, and flags repeats and long names", () => {
    const ok = parse(["1,scratch,,junior-men; Junior Women,10,km,"]);
    expect(ok.errors).toEqual([]);
    expect(ok.races[0]).toMatchObject({
      raceGroup: "Junior Men / Junior Women",
      raceGroupGenerated: true,
      categories: ["junior-men", "junior-women"],
    });
    const repeated = parse(["1,scratch,,Elite Men; elite-men,10,km,"]);
    expect(repeated.errors[0]).toMatchObject({ column: "categories" });
    const long = parse([`1,scratch,${"x".repeat(201)},Elite Men,10,km,`]);
    expect(long.errors[0]).toMatchObject({ column: "group_name" });
  });
});

describe("generateRaceGroupName", () => {
  it("keeps a single category name", () => {
    expect(generateRaceGroupName(["Elite Men"])).toBe("Elite Men");
  });
  it("merges categories that share a final word", () => {
    expect(generateRaceGroupName(["Elite Men", "U23 Men"])).toBe("Elite & U23 Men");
    expect(generateRaceGroupName(["Elite Women", "U23 Women", "Junior Women"])).toBe(
      "Elite & U23 & Junior Women",
    );
  });
  it("joins unrelated categories with a slash", () => {
    expect(generateRaceGroupName(["Elite Men", "U23 Women"])).toBe("Elite Men / U23 Women");
  });
  it("reads sensibly for category names outside the standard list", () => {
    expect(generateRaceGroupName(["Masters 40-49 Men", "Masters 50+ Men"])).toBe(
      "Masters 40-49 & Masters 50+ Men",
    );
    expect(generateRaceGroupName(["Para C1-C3 Women", "Tandem Men"])).toBe(
      "Para C1-C3 Women / Tandem Men",
    );
    expect(generateRaceGroupName(["Elite Men", "U23 Men", "Elite Women"])).toBe(
      "Elite Men / U23 Men / Elite Women",
    );
    expect(generateRaceGroupName(["Open", "Novice Open"])).toBe("Open / Novice Open");
  });
  it("returns an empty string for no categories", () => {
    expect(generateRaceGroupName([])).toBe("");
  });
  it("handles very long runs of spaces in linear time", () => {
    const gap = " ".repeat(100_000);
    const started = Date.now();
    expect(generateRaceGroupName([`Elite${gap}Men`, `U23${gap}Men`])).toBe("Elite & U23 Men");
    expect(generateRaceGroupName([`Elite${gap}Men`, `U23${gap}Women`])).toContain(" / ");
    expect(generateRaceGroupName([`Elite${gap}`, `U23${gap}!`])).toContain(" / ");
    // Generous limit: a backtracking regex would take far longer than this.
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
