import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { assertSampleEntriesCsvAvailable, resolveSampleEntriesCsvPath } from "./sample-path.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const defaultSample = path.join(repoRoot, "docs/sample-entries.csv");

describe("resolveSampleEntriesCsvPath", () => {
  const original = process.env.TCS_SAMPLE_ENTRIES_CSV;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.TCS_SAMPLE_ENTRIES_CSV;
    } else {
      process.env.TCS_SAMPLE_ENTRIES_CSV = original;
    }
  });

  it("resolves the repo sample file by default", () => {
    expect(existsSync(defaultSample)).toBe(true);
    expect(resolveSampleEntriesCsvPath()).toBe(defaultSample);
    expect(() => assertSampleEntriesCsvAvailable()).not.toThrow();
  });

  it("uses TCS_SAMPLE_ENTRIES_CSV when the file exists", () => {
    process.env.TCS_SAMPLE_ENTRIES_CSV = defaultSample;
    expect(resolveSampleEntriesCsvPath()).toBe(defaultSample);
  });

  it("fails when TCS_SAMPLE_ENTRIES_CSV is set but the file is missing (SPEC 2.3)", () => {
    process.env.TCS_SAMPLE_ENTRIES_CSV = "/tmp/nonexistent-sample-entries.csv";
    expect(() => resolveSampleEntriesCsvPath()).toThrow(/does not exist/);
    expect(() => assertSampleEntriesCsvAvailable()).toThrow(/does not exist/);
  });
});
