import {
  RecordsMappingResponseSchema,
  type CategoryResponse,
  type RecordsMappingResponse,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import {
  allRecordsLocked,
  distinctRecordCategoriesByGender,
  getMeetingRecordMappingMaxVersion,
  listMeetingRecordMappings,
} from "./store.js";

export function buildRecordsMappingResponse(
  db: SqliteDatabase,
  meetingId: string,
  categories: CategoryResponse[],
): RecordsMappingResponse {
  const saved = new Map(
    listMeetingRecordMappings(db, meetingId).map((m) => [m.categoryId, m.recordCategory]),
  );
  const mappings = categories.map((category) => {
    const override = saved.get(category.id);
    const recordCategory = override === undefined ? (category.recordCategory ?? null) : override;
    return {
      categoryId: category.id,
      categoryName: category.name,
      gender: category.gender,
      defaultRecordCategory: category.recordCategory ?? null,
      recordCategory,
    };
  });
  return RecordsMappingResponseSchema.parse({
    mappings,
    availableRecordCategories: distinctRecordCategoriesByGender(db, meetingId),
    allLocked: allRecordsLocked(db, meetingId),
    version: getMeetingRecordMappingMaxVersion(db, meetingId),
  });
}
