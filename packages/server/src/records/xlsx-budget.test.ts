import { deflateRawSync } from "node:zlib";
import {
  PROGRAMME_IMPORT_XLSX_MAX_UNCOMPRESSED_BYTES,
  RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES,
} from "@tcs/shared";
import { describe, expect, it } from "vitest";
import { readProgrammeSheet } from "../races/import.js";
import { buildSyntheticRecordsXlsxBuffer } from "./synthetic-xlsx.js";
import { parseRecordsFile } from "./workbook.js";
import { unpackXlsx } from "./xlsx-budget.js";

type Entry = { name: string; data: Buffer; declared?: number; hidden?: boolean };

/** ZIP with any declared size; a `hidden` entry is left out of the directory at the end. */
function craftZip(entries: Entry[]): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const packed = deflateRawSync(entry.data);
    const declared = entry.declared ?? entry.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.length, 26);
    files.push(local, name, packed);
    if (!entry.hidden) {
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(8, 10);
      central.writeUInt32LE(packed.length, 20);
      central.writeUInt32LE(declared, 24);
      central.writeUInt16LE(name.length, 28);
      central.writeUInt32LE(offset, 42);
      directory.push(central, name);
    }
    offset += 30 + name.length + packed.length;
  }
  const listed = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.filter((entry) => !entry.hidden).length, 10);
  end.writeUInt32LE(listed.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, listed, end]);
}

const MAX = RECORDS_XLSX_MAX_UNCOMPRESSED_BYTES;
const SHEET = "xl/worksheets/sheet1.xml";

describe("xlsx unpacked-size limit (#217)", () => {
  it("reads a normal workbook the same as before", async () => {
    const buffer = await buildSyntheticRecordsXlsxBuffer();
    const parsed = await parseRecordsFile({ fileName: "synthetic-national.xlsx", buffer });
    expect(parsed.valid).toBe(true);
    expect(parsed.records).toHaveLength(3);
  });

  it("answers 413 when the archive understates its sizes", async () => {
    const bomb = craftZip([{ name: SHEET, data: Buffer.alloc(MAX + 1), declared: 100 }]);
    expect(bomb.length).toBeLessThan(100_000);
    await expect(parseRecordsFile({ fileName: "bomb.xlsx", buffer: bomb })).rejects.toMatchObject({
      status: 413,
      code: "records_file_too_large",
    });
    expect(PROGRAMME_IMPORT_XLSX_MAX_UNCOMPRESSED_BYTES).toBeLessThanOrEqual(MAX);
    await expect(readProgrammeSheet("bomb.xlsx", bomb.toString("base64"))).rejects.toMatchObject({
      status: 413,
      code: "programme_import_file_too_large",
    });
  });

  it("counts all parts together, and an honest oversized file", () => {
    const half = Buffer.alloc(600);
    const parts = [
      { name: "a.xml", data: half, declared: 1 },
      { name: "b.xml", data: half, declared: 1 },
    ];
    expect(unpackXlsx(craftZip(parts), 1_000).kind).toBe("too_large");
    expect(unpackXlsx(craftZip(parts), 1_200).kind).toBe("ok");
    expect(unpackXlsx(craftZip([{ name: "a.xml", data: half }]), 599).kind).toBe("too_large");
  });

  it("drops a part that is missing from the directory, so the parser never sees it", () => {
    const unpacked = unpackXlsx(
      craftZip([
        { name: "hidden.xml", data: Buffer.alloc(5_000), hidden: true },
        { name: "a.xml", data: Buffer.from("kept") },
      ]),
      1_000,
    );
    if (unpacked.kind !== "ok") throw new Error(unpacked.kind);
    expect(unpacked.buffer.includes("kept")).toBe(true);
    expect(unpacked.buffer.includes("hidden.xml")).toBe(false);
  });

  it("refuses files that are not a readable archive", async () => {
    const good = craftZip([{ name: SHEET, data: Buffer.from("<x/>") }]);
    const badOffset = Buffer.from(good);
    badOffset.writeUInt32LE(0xfffffff0, good.length - 6);
    for (const buffer of [
      Buffer.alloc(0),
      Buffer.from("not-a-zip"),
      good.subarray(20),
      badOffset,
      craftZip([]),
    ]) {
      expect(unpackXlsx(buffer, MAX).kind).toBe("unreadable");
    }
    await expect(
      parseRecordsFile({ fileName: "bad.xlsx", buffer: Buffer.from("not-a-zip") }),
    ).rejects.toMatchObject({ status: 400, code: "records_invalid" });
  });
});
