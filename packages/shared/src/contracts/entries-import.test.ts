import { describe, expect, it } from "vitest";
import { ENTRIES_IMPORT_CSV_MAX_BYTES, EntriesImportBodySchema } from "./entries-import.js";

describe("EntriesImportBodySchema", () => {
  it("rejects CSV whose UTF-8 byte length exceeds the limit when code-unit length is below it", () => {
    const fourByteChar = "\u{1F600}";
    const unitUtf8Bytes = new TextEncoder().encode(fourByteChar).byteLength;
    expect(unitUtf8Bytes).toBe(4);

    const repeatCount = Math.floor(ENTRIES_IMPORT_CSV_MAX_BYTES / unitUtf8Bytes) + 1;
    const csv = fourByteChar.repeat(repeatCount);
    expect(csv.length).toBeLessThan(ENTRIES_IMPORT_CSV_MAX_BYTES);
    expect(new TextEncoder().encode(csv).byteLength).toBeGreaterThan(ENTRIES_IMPORT_CSV_MAX_BYTES);

    const result = EntriesImportBodySchema.safeParse({ csv });
    expect(result.success).toBe(false);
  });

  it("accepts CSV just under the UTF-8 byte limit", () => {
    const csv = "a".repeat(ENTRIES_IMPORT_CSV_MAX_BYTES - 1);
    expect(new TextEncoder().encode(csv).byteLength).toBe(ENTRIES_IMPORT_CSV_MAX_BYTES - 1);

    const result = EntriesImportBodySchema.safeParse({ csv });
    expect(result.success).toBe(true);
  });
});
