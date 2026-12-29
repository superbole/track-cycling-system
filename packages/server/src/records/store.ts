import { randomUUID } from "node:crypto";
import type { Parsed1500mRecord, RecordScope } from "@tcs/shared";

type RecordGender = "M" | "W";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";

export type RecordRow = {
  id: string;
  meetingId: string;
  scope: RecordScope;
  province: string | null;
  gender: "M" | "W";
  recordCategory: string;
  discipline: "1500m";
  timeMs: number;
  holderName: string | null;
  location: string | null;
  dateSet: string | null;
  locked: boolean;
  sourceFile: string;
};

type RecordDbRow = {
  id: string;
  meeting_id: string;
  scope: RecordScope;
  province: string | null;
  gender: "M" | "W";
  record_category: string;
  discipline: string;
  time_ms: number;
  holder_name: string | null;
  location: string | null;
  date_set: string | null;
  locked: number;
  source_file: string;
};

function mapRow(row: RecordDbRow): RecordRow {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    scope: row.scope,
    province: row.province,
    gender: row.gender,
    recordCategory: row.record_category,
    discipline: "1500m",
    timeMs: row.time_ms,
    holderName: row.holder_name,
    location: row.location,
    dateSet: row.date_set,
    locked: row.locked === 1,
    sourceFile: row.source_file,
  };
}

export function listRecordsForMeeting(db: SqliteDatabase, meetingId: string): RecordRow[] {
  const rows = db
    .prepare(
      `SELECT id, meeting_id, scope, province, gender, record_category, discipline, time_ms,
              holder_name, location, date_set, locked, source_file
         FROM Record
        WHERE meeting_id = ?
        ORDER BY gender, record_category`,
    )
    .all(meetingId) as RecordDbRow[];
  return rows.map(mapRow);
}

export function findRecordByKey(
  db: SqliteDatabase,
  args: {
    meetingId: string;
    scope: RecordScope;
    province: string | null;
    gender: "M" | "W";
    recordCategory: string;
  },
): RecordRow | null {
  const row = db
    .prepare(
      `SELECT id, meeting_id, scope, province, gender, record_category, discipline, time_ms,
              holder_name, location, date_set, locked, source_file
         FROM Record
        WHERE meeting_id = ? AND scope = ? AND COALESCE(province, '') = COALESCE(?, '')
          AND gender = ? AND record_category = ? AND discipline = '1500m'`,
    )
    .get(args.meetingId, args.scope, args.province, args.gender, args.recordCategory) as
    RecordDbRow | undefined;
  return row ? mapRow(row) : null;
}

export type LockedConflict = {
  gender: "M" | "W";
  recordCategory: string;
  message: string;
};

export type LockedUnchanged = LockedConflict;

function recordDetailsDiffer(existing: RecordRow, incoming: Parsed1500mRecord): boolean {
  const norm = (value: string | null | undefined): string => (value ?? "").trim();
  return (
    norm(existing.holderName) !== norm(incoming.holderName) ||
    norm(existing.location) !== norm(incoming.location) ||
    norm(existing.dateSet) !== norm(incoming.dateSet)
  );
}

export function findLockedImportUnchanged(
  db: SqliteDatabase,
  meetingId: string,
  scope: RecordScope,
  province: string | null,
  incoming: Parsed1500mRecord[],
): LockedUnchanged[] {
  const notes: LockedUnchanged[] = [];
  for (const record of incoming) {
    const existing = findRecordByKey(db, {
      meetingId,
      scope,
      province,
      gender: record.gender as RecordGender,
      recordCategory: record.recordCategory,
    });
    if (!existing?.locked) {
      continue;
    }
    if (existing.timeMs !== record.timeMs) {
      continue;
    }
    if (recordDetailsDiffer(existing, record)) {
      notes.push({
        gender: record.gender as RecordGender,
        recordCategory: record.recordCategory,
        message: "Locked record unchanged (incoming holder, location, or date differs)",
      });
    }
  }
  return notes;
}

export function findLockedImportConflicts(
  db: SqliteDatabase,
  meetingId: string,
  scope: RecordScope,
  province: string | null,
  incoming: Parsed1500mRecord[],
): LockedConflict[] {
  const conflicts: LockedConflict[] = [];
  for (const record of incoming) {
    const existing = findRecordByKey(db, {
      meetingId,
      scope,
      province,
      gender: record.gender as RecordGender,
      recordCategory: record.recordCategory,
    });
    if (!existing?.locked) {
      continue;
    }
    if (existing.timeMs !== record.timeMs) {
      conflicts.push({
        gender: record.gender as RecordGender,
        recordCategory: record.recordCategory,
        message: "Locked record cannot change time",
      });
    }
  }
  return conflicts;
}

export function replaceMeetingRecordsImport(args: {
  db: SqliteDatabase;
  meetingId: string;
  scope: RecordScope;
  province: string | null;
  sourceFile: string;
  records: Parsed1500mRecord[];
}): { importedCount: number; replacedCount: number } {
  const { db, meetingId, scope, province, sourceFile, records } = args;
  const now = utcNowIso();
  const incomingKeys = new Set(records.map((r) => `${r.gender}\0${r.recordCategory}`));
  const importGenders = new Set(records.map((r) => r.gender as RecordGender));

  const run = db.transaction(() => {
    const existing = listRecordsForMeeting(db, meetingId).filter(
      (r) => r.scope === scope && (r.province ?? null) === province,
    );

    let replacedCount = 0;
    for (const row of existing) {
      if (!importGenders.has(row.gender)) {
        continue;
      }
      const key = `${row.gender}\0${row.recordCategory}`;
      if (row.locked) {
        continue;
      }
      if (!incomingKeys.has(key)) {
        db.prepare(`DELETE FROM Record WHERE id = ?`).run(row.id);
        replacedCount += 1;
      }
    }

    let importedCount = 0;
    for (const record of records) {
      const current = findRecordByKey(db, {
        meetingId,
        scope,
        province,
        gender: record.gender as RecordGender,
        recordCategory: record.recordCategory,
      });
      if (current?.locked) {
        continue;
      }
      if (current) {
        db.prepare(
          `UPDATE Record SET time_ms = ?, holder_name = ?, location = ?, date_set = ?,
                  source_file = ?, updated_at = ?
            WHERE id = ?`,
        ).run(
          record.timeMs,
          record.holderName,
          record.location,
          record.dateSet,
          sourceFile,
          now,
          current.id,
        );
        replacedCount += 1;
      } else {
        db.prepare(
          `INSERT INTO Record (
            id, meeting_id, scope, province, gender, record_category, discipline, time_ms,
            holder_name, location, date_set, locked, source_file, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, '1500m', ?, ?, ?, ?, 0, ?, ?, ?)`,
        ).run(
          randomUUID(),
          meetingId,
          scope,
          province,
          record.gender,
          record.recordCategory,
          record.timeMs,
          record.holderName,
          record.location,
          record.dateSet,
          sourceFile,
          now,
          now,
        );
        importedCount += 1;
      }
    }
    return { importedCount, replacedCount };
  });

  return run();
}

export function isMeetingRecordsLocked(db: SqliteDatabase, meetingId: string): boolean {
  const row = db
    .prepare(`SELECT records_locked_at AS recordsLockedAt FROM Meeting WHERE id = ?`)
    .get(meetingId) as { recordsLockedAt: string | null } | undefined;
  return row?.recordsLockedAt != null;
}

export function setMeetingRecordsLocked(db: SqliteDatabase, meetingId: string): void {
  const now = utcNowIso();
  db.prepare(
    `UPDATE Meeting SET records_locked_at = ?, updated_at = ?
      WHERE id = ? AND records_locked_at IS NULL`,
  ).run(now, now, meetingId);
}

export function lockAllMeetingRecords(db: SqliteDatabase, meetingId: string): number {
  const now = utcNowIso();
  setMeetingRecordsLocked(db, meetingId);
  const result = db
    .prepare(
      `UPDATE Record SET locked = 1, updated_at = ?
        WHERE meeting_id = ? AND locked = 0`,
    )
    .run(now, meetingId);
  return result.changes;
}

export function allRecordsLocked(db: SqliteDatabase, meetingId: string): boolean {
  if (isMeetingRecordsLocked(db, meetingId)) {
    return true;
  }
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN locked = 1 THEN 1 ELSE 0 END) AS locked_count
         FROM Record
        WHERE meeting_id = ?`,
    )
    .get(meetingId) as { total: number; locked_count: number | null };
  if (row.total === 0) {
    return false;
  }
  return row.total === (row.locked_count ?? 0);
}

export type MappingRow = {
  categoryId: string;
  recordCategory: string | null;
};

export function getMeetingRecordMapping(
  db: SqliteDatabase,
  meetingId: string,
  categoryId: string,
): string | null | undefined {
  const row = db
    .prepare(
      `SELECT record_category FROM MeetingCategoryRecordMapping
        WHERE meeting_id = ? AND category_id = ?`,
    )
    .get(meetingId, categoryId) as { record_category: string | null } | undefined;
  return row ? row.record_category : undefined;
}

export function getMeetingRecordsMappingVersion(db: SqliteDatabase, meetingId: string): number {
  const row = db
    .prepare(`SELECT records_mapping_version AS version FROM Meeting WHERE id = ?`)
    .get(meetingId) as { version: number } | undefined;
  return row?.version ?? 0;
}

export function countMeetingRecords(db: SqliteDatabase, meetingId: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS total FROM Record WHERE meeting_id = ?`)
    .get(meetingId) as { total: number };
  return row.total;
}

export function saveMeetingRecordMappings(
  db: SqliteDatabase,
  meetingId: string,
  mappings: MappingRow[],
  expectedVersion: number,
): void {
  const now = utcNowIso();
  const run = db.transaction(() => {
    const bumped = db
      .prepare(
        `UPDATE Meeting
            SET records_mapping_version = records_mapping_version + 1,
                updated_at = ?
          WHERE id = ? AND records_mapping_version = ?`,
      )
      .run(now, meetingId, expectedVersion);
    if (bumped.changes !== 1) {
      throw Object.assign(new Error("Record mapping was changed by another official"), {
        mappingVersionConflict: true as const,
      });
    }
    const upsert = db.prepare(
      `INSERT INTO MeetingCategoryRecordMapping (meeting_id, category_id, record_category, version, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?)
        ON CONFLICT(meeting_id, category_id) DO UPDATE SET
          record_category = excluded.record_category,
          version = MeetingCategoryRecordMapping.version + 1,
          updated_at = excluded.updated_at`,
    );
    for (const mapping of mappings) {
      upsert.run(meetingId, mapping.categoryId, mapping.recordCategory, now, now);
    }
  });
  run();
}

export function listMeetingRecordMappings(db: SqliteDatabase, meetingId: string): MappingRow[] {
  const rows = db
    .prepare(
      `SELECT category_id, record_category FROM MeetingCategoryRecordMapping WHERE meeting_id = ?`,
    )
    .all(meetingId) as Array<{ category_id: string; record_category: string | null }>;
  return rows.map((row) => ({
    categoryId: row.category_id,
    recordCategory: row.record_category,
  }));
}

export function distinctRecordCategoriesByGender(
  db: SqliteDatabase,
  meetingId: string,
): { M: string[]; W: string[] } {
  const rows = db
    .prepare(
      `SELECT gender, record_category FROM Record WHERE meeting_id = ? GROUP BY gender, record_category`,
    )
    .all(meetingId) as Array<{ gender: "M" | "W"; record_category: string }>;
  const M = rows
    .filter((r) => r.gender === "M")
    .map((r) => r.record_category)
    .sort();
  const W = rows
    .filter((r) => r.gender === "W")
    .map((r) => r.record_category)
    .sort();
  return { M, W };
}
