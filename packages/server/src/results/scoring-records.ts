import type { ScoringCategory, ScoringRecord } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { listMeetingRecordMappings, listRecordsForMeeting } from "../records/store.js";

/** The meeting's imported records in the shape the scoring engine takes. */
export function loadScoringRecords(db: SqliteDatabase, meetingId: string): ScoringRecord[] {
  return listRecordsForMeeting(db, meetingId).map((r) => ({
    scope: r.scope,
    province: r.province,
    gender: r.gender,
    recordCategory: r.recordCategory,
    discipline: r.discipline,
    timeMs: r.timeMs,
  }));
}

/**
 * Apply the meeting's category → record category mapping (SPEC.md 7.2) to
 * scoring categories. A saved mapping wins, including an empty one (no record
 * category, so never flagged); a category with no saved mapping keeps its
 * default record category.
 */
export function applyRecordMapping(
  db: SqliteDatabase,
  meetingId: string,
  categories: ScoringCategory[],
): ScoringCategory[] {
  const mapped = new Map(
    listMeetingRecordMappings(db, meetingId).map((m) => [m.categoryId, m.recordCategory]),
  );
  return categories.map((c) =>
    mapped.has(c.id) ? { ...c, recordCategory: mapped.get(c.id) ?? null } : c,
  );
}

/**
 * The province to check provincial records for, or null when the value is not one (#423).
 * `province_or_club` is free text and holds a province or a club. The provinces the meeting's
 * provincial records were loaded for are the only ones that can match, so the value counts as a
 * province only when it names one of them, whatever its case or spacing.
 */
export function riderProvince(
  provinceOrClub: string | null,
  records: ScoringRecord[],
): string | null {
  const key = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const wanted = key(provinceOrClub ?? "");
  if (wanted === "") return null;
  return (
    records.find((r) => r.scope === "provincial" && r.province && key(r.province) === wanted)
      ?.province ?? null
  );
}
