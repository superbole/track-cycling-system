import {
  BLOCK_TITLE_MEN_1500M,
  BLOCK_TITLE_WOMEN_1500M,
  RECORDS_SHEET_MEN,
  RECORDS_SHEET_WOMEN,
} from "@tcs/shared";
import writeExcelFile from "write-excel-file/node";

function toSheetRows(rows: string[][]) {
  return rows.map((row) => row.map((value) => ({ value })));
}

/** Synthetic national workbook bytes for integration tests (no real rider data). */
export async function buildSyntheticRecordsXlsxBuffer(): Promise<Buffer> {
  const menRows = [
    [BLOCK_TITLE_MEN_1500M],
    ["Category", "Time", "Competitor", "Province", "Location", "Date"],
    ["U/13", "1:33.44", "Youth A. Sample", "WC", "Velodrome A", "2020-01-15"],
    ["Elite", "02:12.2", "Pro B. Sample", "GP", "Velodrome B", "2019-06-01"],
  ];
  const womenRows = [
    [BLOCK_TITLE_WOMEN_1500M],
    ["Category", "Time", "Competitor", "Province", "Location", "Date"],
    ["Open Masters", "1:45.00", "Master W. Sample", "WC", "Venue", "2021-01-01"],
  ];
  const buffer = await writeExcelFile([
    { data: toSheetRows(menRows), sheet: RECORDS_SHEET_MEN },
    { data: toSheetRows(womenRows), sheet: RECORDS_SHEET_WOMEN },
  ]).toBuffer();
  return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
}
