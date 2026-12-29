import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CANONICAL_CATEGORIES } from "../contracts/categories.js";
import { parseEntriesCsv } from "./parse.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function sampleFileText(): string {
  return readFileSync(path.join(repoRoot, "docs/sample-entries.csv"), "utf8");
}

describe("parseEntriesCsv", () => {
  it("accepts docs/sample-entries.csv for a national meeting", () => {
    const result = parseEntriesCsv(sampleFileText(), {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.rowCount).toBe(13);
    expect(result.rows[0]).toMatchObject({
      raceNumber: "1",
      categoryId: "elite-men",
      events: ["points", "scratch", "1500m"],
    });
  });

  it("rejects a wrong header", () => {
    const result = parseEntriesCsv("race_number,first_name\n1,Alex", {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toMatchObject({ row: 1, column: "header" });
  });

  it("rejects duplicate CSA IDs in the file", () => {
    const header =
      "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
    const rows =
      "10,Alex,One,M,Elite Men,Club,CSA-DUP-FILE,points\n11,Sam,Two,M,Elite Men,Club,CSA-DUP-FILE,scratch\n";
    const result = parseEntriesCsv(header + rows, {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(false);
    expect(
      result.errors.some(
        (error) => error.column === "csa_id" && error.message === "Duplicate CSA ID in this file",
      ),
    ).toBe(true);
  });

  it("rejects duplicate race numbers in the file", () => {
    const header =
      "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
    const row =
      "1,Alex,Test,M,Elite Men,Club,,points|scratch|1500m\n1,Sam,Other,M,Elite Men,Club,,points\n";
    const result = parseEntriesCsv(header + row, {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.column === "race_number")).toBe(true);
  });

  it("rejects a 13-digit national-ID-like CSA ID", () => {
    const header =
      "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
    const row = "2,Alex,Test,M,Elite Men,Club,1234567890123,points\n"; // pii-allow: not-an-sa-id
    const result = parseEntriesCsv(header + row, {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.column === "csa_id")).toBe(true);
  });

  it("rejects Open/mixed gender X in a row", () => {
    const header =
      "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
    const row = "4,Alex,Test,X,Elite Men,Club,,points\n";
    const result = parseEntriesCsv(header + row, {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.column === "gender")).toBe(true);
  });

  it("accepts UTF-8 BOM, CRLF rows and semicolon-separated events", () => {
    const header =
      "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
    const row = "5,Sam,Sample,M,Elite Men,Club,,points;scratch\r\n";
    const result = parseEntriesCsv(`\ufeff${header}${row}`, {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(true);
    expect(result.rows[0]?.events).toEqual(["points", "scratch"]);
  });

  it("maps Under 17 Boys to U17 Boys", () => {
    const header =
      "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
    const row = "3,Alex,Test,M,Under 17 Boys,Club,,scratch\n";
    const result = parseEntriesCsv(header + row, {
      categories: CANONICAL_CATEGORIES,
      meetingLevel: "national",
    });
    expect(result.valid).toBe(true);
    expect(result.rows[0]?.categoryId).toBe("u17-boys");
  });
});
