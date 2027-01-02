import {
  IdempotencyKeySchema,
  MeetingIdParamsSchema,
  RECORDS_IMPORT_MAX_BODY_BYTES,
  RecordPublicResponseSchema,
  RecordResponseSchema,
  RecordsImportBodySchema,
  RecordsImportDryRunResponseSchema,
  RecordsListOfficialResponseSchema,
  RecordsListResponseSchema,
  RecordsLockResponseSchema,
  RecordsMappingPutBodySchema,
  RecordsMappingPutResponseSchema,
  canPerform,
  type Role,
  versionConflictResponse,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { hashWriteRequest } from "../safe-write/hash.js";
import { findIdempotencyRecord, parseStoredResponseBody } from "../safe-write/idempotency.js";
import {
  executeIdempotentWrite,
  readIdempotencyKey,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import { rescoreRacesAfterRecordsChange } from "../results/recompute.js";
import { listCategories } from "../entries/store.js";
import { RecordWriteError } from "./errors.js";
import {
  commitParsedRecordsImport,
  parseRecordsImportFile,
  validateRecordsImport,
} from "./import.js";
import { buildRecordsMappingResponse } from "./mapping-response.js";
import {
  allRecordsLocked,
  countMeetingRecords,
  distinctRecordCategoriesByGender,
  isMeetingRecordsLocked,
  listRecordsForMeeting,
  listMeetingRecordMappings,
  lockAllMeetingRecords,
  saveMeetingRecordMappings,
} from "./store.js";

export const RECORDS_IMPORT_JSON_BODY_LIMIT =
  Math.ceil((RECORDS_IMPORT_MAX_BODY_BYTES * 4) / 3) + 8192;

export type RegisterRecordRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

function isDryRunQuery(request: FastifyRequest): boolean {
  const raw = (request.query as { dry_run?: string | boolean } | undefined)?.dry_run;
  return raw === true || raw === "true" || raw === "1";
}

function parseIdempotencyKey(
  request: FastifyRequest,
  reply: FastifyReply,
): string | undefined | null {
  const rawKey = readIdempotencyKey(request);
  if (rawKey === undefined) {
    return undefined;
  }
  const keyParsed = IdempotencyKeySchema.safeParse(rawKey);
  if (!keyParsed.success) {
    sendApiError(
      reply,
      400,
      "bad_request",
      "Idempotency-Key must be 1–128 printable ASCII characters without spaces",
    );
    return null;
  }
  return rawKey;
}

function sendRecordWriteError(reply: FastifyReply, error: unknown): FastifyReply | undefined {
  if (error instanceof RecordWriteError) {
    return sendApiError(reply, error.status, error.code, error.message);
  }
  return undefined;
}

function resolveImportProvince(
  meeting: { level: "national" | "provincial"; province: string | null },
  scope: "national" | "provincial",
  bodyProvince: string | undefined,
): string | null | { error: string } {
  if (scope === "national") {
    return null;
  }
  if (bodyProvince && meeting.province && bodyProvince !== meeting.province) {
    return {
      error: `Provincial records import province must match the meeting province (${meeting.province})`,
    };
  }
  const province = bodyProvince ?? meeting.province;
  if (!province) {
    return { error: "Provincial records import requires a province on the meeting or in the body" };
  }
  return province;
}

function toPublicRecord(row: ReturnType<typeof listRecordsForMeeting>[number]) {
  return RecordPublicResponseSchema.parse({
    id: row.id,
    scope: row.scope,
    province: row.province,
    gender: row.gender,
    recordCategory: row.recordCategory,
    discipline: row.discipline,
    timeMs: row.timeMs,
    location: row.location,
    dateSet: row.dateSet,
    locked: row.locked,
    sourceFile: row.sourceFile,
  });
}

function toOfficialRecord(row: ReturnType<typeof listRecordsForMeeting>[number]) {
  return RecordResponseSchema.parse({
    ...toPublicRecord(row),
    holderName: row.holderName,
  });
}

function canViewHolderName(roles: readonly Role[]): boolean {
  return canPerform(roles, "view_record_holder_names");
}

function validateMappingCategoryGenders(
  categories: ReturnType<typeof listCategories>,
  mappings: Array<{ categoryId: string; recordCategory: string | null }>,
): string | null {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  for (const item of mappings) {
    if (item.recordCategory === null) {
      continue;
    }
    const category = categoryById.get(item.categoryId);
    if (!category) {
      continue; // PUT route rejects unknown categoryId before this helper runs.
    }
    if (category.gender !== "M" && category.gender !== "W") {
      return `Record category mapping applies only to men's and women's categories (${category.name})`;
    }
  }
  return null;
}

function validateMappingRecordCategories(
  db: ReturnType<RegisterRecordRoutesOptions["getDb"]>,
  meetingId: string,
  categories: ReturnType<typeof listCategories>,
  mappings: Array<{ categoryId: string; recordCategory: string | null }>,
): string | null {
  const available = distinctRecordCategoriesByGender(db, meetingId);
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const saved = new Map(
    listMeetingRecordMappings(db, meetingId).map((m) => [m.categoryId, m.recordCategory]),
  );
  for (const item of mappings) {
    if (item.recordCategory === null) {
      continue;
    }
    const category = categoryById.get(item.categoryId);
    if (!category) {
      continue; // PUT route rejects unknown categoryId before this helper runs.
    }
    const gender = category.gender === "W" ? "W" : "M";
    const allowed = available[gender];
    if (!allowed.includes(item.recordCategory)) {
      // An untouched default or previously saved band that the import did not supply is
      // echoed back unchanged by the mapping page; only a changed value is an explicit choice.
      const override = saved.get(item.categoryId);
      const current = override === undefined ? (category.recordCategory ?? null) : override;
      if (current === item.recordCategory) {
        continue;
      }
      return `Unknown record category for ${category.name}: ${item.recordCategory}`;
    }
  }
  return null;
}

export async function registerRecordRoutes(
  app: FastifyInstance,
  options: RegisterRecordRoutesOptions,
): Promise<void> {
  const guards = createRbacGuards(
    options.getDb,
    options.demoMode === true ? { demoMode: true } : {},
  );

  const attachAuth = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const auth = await options.resolveAuth(request);
    if (auth) {
      request.auth = auth;
      return;
    }
    delete request.auth;
    void sendApiError(reply, 401, "unauthorized", "Authentication required");
  };

  app.get(
    "/api/v1/meetings/:meetingId/records",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races"), guards.requireMeetingScope],
    },
    async (request, reply) => {
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }
      const rows = listRecordsForMeeting(db, meeting.id);
      const allLocked = allRecordsLocked(db, meeting.id);
      const showHolder = canViewHolderName(request.rbac?.roles ?? []);
      if (showHolder) {
        return RecordsListOfficialResponseSchema.parse({
          records: rows.map(toOfficialRecord),
          allLocked,
        });
      }
      return RecordsListResponseSchema.parse({
        records: rows.map(toPublicRecord),
        allLocked,
      });
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/records/import",
    {
      bodyLimit: RECORDS_IMPORT_JSON_BODY_LIMIT,
      preHandler: [
        attachAuth,
        guards.requirePermission("import_entries_or_records"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsedBody = validateRequest(RecordsImportBodySchema, request.body ?? {}, reply);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const provinceResult = resolveImportProvince(
        meeting,
        parsedBody.data.scope,
        parsedBody.data.province,
      );
      if (
        provinceResult !== null &&
        typeof provinceResult === "object" &&
        "error" in provinceResult
      ) {
        const mismatch =
          parsedBody.data.scope === "provincial" &&
          parsedBody.data.province &&
          meeting.province &&
          parsedBody.data.province !== meeting.province;
        return sendApiError(
          reply,
          400,
          mismatch ? "records_province_mismatch" : "records_province_required",
          provinceResult.error,
        );
      }

      const importArgs = {
        meetingId: meeting.id,
        fileName: parsedBody.data.fileName,
        fileBase64: parsedBody.data.fileBase64,
        scope: parsedBody.data.scope,
        province: provinceResult as string | null,
        ...(parsedBody.data.sheetGender === undefined
          ? {}
          : { csvSheetGender: parsedBody.data.sheetGender }),
      };

      if (isDryRunQuery(request)) {
        try {
          const validation = await validateRecordsImport(db, importArgs);
          return RecordsImportDryRunResponseSchema.parse({
            dryRun: true,
            valid: validation.valid,
            recordCount: validation.recordCount,
            recordCategories: validation.recordCategories,
            errors: validation.errors,
            lockedConflicts: validation.lockedConflicts,
            lockedUnchanged: validation.lockedUnchanged,
          });
        } catch (error) {
          const sent = sendRecordWriteError(reply, error);
          if (sent) {
            return sent;
          }
          throw error;
        }
      }

      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const importPath = `/api/v1/meetings/${meeting.id}/records/import`;
      const importBody = request.body ?? {};
      if (rawKey !== undefined) {
        const cached = findIdempotencyRecord(db, auth.sessionId, rawKey);
        if (cached) {
          const requestHash = hashWriteRequest("POST", importPath, importBody);
          if (cached.requestHash === requestHash) {
            return sendSafeWriteOutcome(reply, {
              kind: "replay",
              status: cached.responseStatus,
              body: parseStoredResponseBody(cached.responseBody),
            });
          }
          return sendApiError(
            reply,
            422,
            "idempotency_key_reuse",
            "Idempotency-Key was already used with a different request",
          );
        }
      }

      if (isMeetingRecordsLocked(db, meeting.id)) {
        return sendApiError(
          reply,
          409,
          "records_locked",
          "Records are locked for this meeting; imports are frozen until a future unlock flow exists",
        );
      }

      try {
        const { parsed } = await parseRecordsImportFile({
          fileName: importArgs.fileName,
          fileBase64: importArgs.fileBase64,
          ...("csvSheetGender" in importArgs && importArgs.csvSheetGender
            ? { csvSheetGender: importArgs.csvSheetGender }
            : {}),
        });
        const validation = await validateRecordsImport(db, importArgs, { parsed });
        if (!validation.valid) {
          return sendApiError(
            reply,
            400,
            "records_invalid",
            "Records file has validation errors or locked conflicts; run a dry run first",
          );
        }

        let rescoredEvents: number[] = [];
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: importPath,
          body: importBody,
          apply: () => {
            const committed = commitParsedRecordsImport(db, {
              meetingId: importArgs.meetingId,
              fileName: importArgs.fileName,
              scope: importArgs.scope,
              province: importArgs.province,
              records: parsed.records,
            });
            rescoredEvents = rescoreRacesAfterRecordsChange(db, meeting.id);
            return committed;
          },
          buildAudit: (after) => ({
            meetingId: meeting.id,
            actor: auditActorFromOfficialRequest(request, "import_entries_or_records"),
            action: "records.import",
            entity: "meeting",
            entityId: meeting.id,
            after: {
              importedCount: after.importedCount,
              replacedCount: after.replacedCount,
              scope: parsedBody.data.scope,
              rescoredEvents,
            },
          }),
          successStatus: 200,
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        const sent = sendRecordWriteError(reply, error);
        if (sent) {
          return sent;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/records/mapping",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races"), guards.requireMeetingScope],
    },
    async (request, reply) => {
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }
      const categories = listCategories(db, { meetingLevel: meeting.level });
      return buildRecordsMappingResponse(db, meeting.id, categories);
    },
  );

  app.put(
    "/api/v1/meetings/:meetingId/records/mapping",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("import_entries_or_records"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(RecordsMappingPutBodySchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const categories = listCategories(db, { meetingLevel: meeting.level });
      const categoryIds = new Set(categories.map((c) => c.id));
      for (const item of parsed.data.mappings) {
        if (!categoryIds.has(item.categoryId)) {
          return sendApiError(
            reply,
            400,
            "records_mapping_invalid",
            `Unknown category: ${item.categoryId}`,
          );
        }
      }

      if (isMeetingRecordsLocked(db, meeting.id)) {
        return sendApiError(
          reply,
          409,
          "records_locked",
          "Record category mapping is frozen after the PC locks records for this meeting",
        );
      }

      const mappingGenderError = validateMappingCategoryGenders(categories, parsed.data.mappings);
      if (mappingGenderError) {
        return sendApiError(reply, 400, "records_mapping_invalid", mappingGenderError);
      }

      const mappingCategoryError = validateMappingRecordCategories(
        db,
        meeting.id,
        categories,
        parsed.data.mappings,
      );
      if (mappingCategoryError) {
        return sendApiError(reply, 400, "records_mapping_invalid", mappingCategoryError);
      }

      const mappingPath = `/api/v1/meetings/${meeting.id}/records/mapping`;

      try {
        let rescoredEvents: number[] = [];
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PUT",
          path: mappingPath,
          body: request.body ?? {},
          apply: () => {
            saveMeetingRecordMappings(db, meeting.id, parsed.data.mappings, parsed.data.version);
            rescoredEvents = rescoreRacesAfterRecordsChange(db, meeting.id);
            return RecordsMappingPutResponseSchema.parse(
              buildRecordsMappingResponse(db, meeting.id, categories),
            );
          },
          buildAudit: (after) => ({
            meetingId: meeting.id,
            actor: auditActorFromOfficialRequest(request, "import_entries_or_records"),
            action: "records.mapping.update",
            entity: "meeting",
            entityId: meeting.id,
            after: { mappingCount: after.mappings.length, rescoredEvents },
          }),
          successStatus: 200,
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "mappingVersionConflict" in error &&
          (error as { mappingVersionConflict?: boolean }).mappingVersionConflict
        ) {
          return reply
            .status(409)
            .send(
              versionConflictResponse(
                "Record mapping was changed by another official; reload and check",
                buildRecordsMappingResponse(db, meeting.id, categories),
              ),
            );
        }
        const sent = sendRecordWriteError(reply, error);
        if (sent) {
          return sent;
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/records/lock",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("review_and_lock_records"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      if (countMeetingRecords(db, meeting.id) === 0) {
        return sendApiError(
          reply,
          422,
          "records_lock_empty",
          "Import records before locking; locking with no records would freeze mapping and imports",
        );
      }

      const lockPath = `/api/v1/meetings/${meeting.id}/records/lock`;

      const outcome = executeIdempotentWrite({
        db,
        sessionId: auth.sessionId,
        idempotencyKey: rawKey,
        method: "POST",
        path: lockPath,
        body: request.body ?? {},
        apply: () => {
          const lockedCount = lockAllMeetingRecords(db, meeting.id);
          return RecordsLockResponseSchema.parse({ lockedCount });
        },
        buildAudit: (after) => ({
          meetingId: meeting.id,
          actor: auditActorFromOfficialRequest(request, "review_and_lock_records"),
          action: "records.lock",
          entity: "meeting",
          entityId: meeting.id,
          after: { lockedCount: after.lockedCount },
        }),
        successStatus: 200,
      });
      return sendSafeWriteOutcome(reply, outcome);
    },
  );
}
