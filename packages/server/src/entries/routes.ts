import { readFileSync } from "node:fs";
import {
  CategoriesListResponseSchema,
  CreateEntryInputSchema,
  ENTRIES_IMPORT_BODY_LIMIT_BYTES,
  EntriesImportBodySchema,
  EntriesImportDryRunResponseSchema,
  EntriesImportQuerySchema,
  isEntriesImportDryRun,
  EntriesListResponseSchema,
  EntryOfficialResponseSchema,
  EntryPublicResponseSchema,
  IdempotencyKeySchema,
  MeetingEntryParamsSchema,
  MeetingIdParamsSchema,
  MeetingRiderParamsSchema,
  RiderOfficialResponseSchema,
  RiderPublicResponseSchema,
  RidersListResponseSchema,
  UpdateEntryInputSchema,
  UpdateRiderInputSchema,
} from "@tcs/shared";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
  preParsingAsyncHookHandler,
} from "fastify";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { CorrectionReasonRequiredError } from "../results/correction-reason.js";
import { rescoreRacesAfterEntryChange } from "../results/rescore.js";
import {
  executeIdempotentWrite,
  executeVersionedWrite,
  readIdempotencyKey,
  resolveExpectedVersion,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import { EntryWriteError } from "./errors.js";
import { canViewCsaId } from "./privacy.js";
import {
  applyEntryUpdate,
  applyRiderUpdate,
  createEntry,
  getEntryJoin,
  getRiderById,
  listCategories,
  getEntryJoinForRider,
  listEntriesForMeeting,
  listRidersForMeeting,
  riderEnteredInMeeting,
  toEntryResponse,
  toRiderResponse,
} from "./store.js";
import { commitParsedEntriesImport, parseMeetingEntriesCsv } from "./import.js";
import { resolveSampleEntriesCsvPath } from "./sample-path.js";
import {
  assertCreateEntryStructuralAllowed,
  assertEntryCorrectionReason,
  assertEntryPatchAllowed,
  assertNoOfficialRaceAffected,
  type EntryWriteAuditPermissions,
} from "./write-guards.js";

class EntriesImportAuditUnavailableError extends Error {
  constructor() {
    super("Entries import completed without audit metadata");
    this.name = "EntriesImportAuditUnavailableError";
  }
}

function requireEntriesImportAudit(
  audit:
    | {
        auditPermission: EntryWriteAuditPermissions["auditAction"];
        programmeLockedOverride: boolean;
        importedRaceNumbers: string[];
      }
    | undefined,
): {
  auditPermission: EntryWriteAuditPermissions["auditAction"];
  programmeLockedOverride: boolean;
  importedRaceNumbers: string[];
} {
  if (!audit) {
    throw new EntriesImportAuditUnavailableError();
  }
  return audit;
}

export type RegisterEntryRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

function includeCsaId(request: FastifyRequest): boolean {
  return canViewCsaId(request.rbac?.roles ?? []);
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

function sendWriteError(reply: FastifyReply, error: unknown): FastifyReply | undefined {
  if (error instanceof EntryWriteError || error instanceof CorrectionReasonRequiredError) {
    return sendApiError(reply, error.status, error.code, error.message);
  }
  return undefined;
}

/**
 * Category, rider and entry routes (SPEC.md 3.1, 3.2, 6.2).
 * Writes use RBAC first, then idempotency / optimistic locking (#31).
 */
export async function registerEntryRoutes(
  app: FastifyInstance,
  options: RegisterEntryRoutesOptions,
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
    "/api/v1/entries/sample.csv",
    {
      preHandler: [attachAuth, guards.requirePermission("import_entries_or_records")],
    },
    async (_request, reply) => {
      const filePath = resolveSampleEntriesCsvPath();
      let body: string;
      try {
        body = readFileSync(filePath, "utf8");
      } catch {
        return sendApiError(
          reply,
          500,
          "sample_unavailable",
          "Sample entries CSV is not available",
        );
      }
      return reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", 'attachment; filename="sample-entries.csv"')
        .send(body);
    },
  );

  // Run auth, permission and meeting scope before Fastify buffers the body (#264),
  // so an unauthenticated or unauthorised caller cannot make the server read up to
  // ENTRIES_IMPORT_BODY_LIMIT_BYTES. The same guards still run in preHandler.
  const runPreHandlerGuard = (
    guard: preHandlerHookHandler,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const result: unknown = guard.call(app, request, reply, (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
      if (result instanceof Promise) {
        result.then(() => resolve(), reject);
      }
    });

  // When a guard has already sent a reply, Fastify stops the lifecycle (reply.sent),
  // so returning no payload here is safe.
  const rejectBeforeBodyRead: preParsingAsyncHookHandler = async (request, reply, payload) => {
    await attachAuth(request, reply);
    if (reply.sent) {
      return;
    }
    const guardSteps = [
      guards.requirePermission("import_entries_or_records"),
      guards.requireMeetingScope,
    ];
    for (const guard of guardSteps) {
      await runPreHandlerGuard(guard, request, reply);
      if (reply.sent) {
        return;
      }
    }
    return payload;
  };

  app.post(
    "/api/v1/meetings/:meetingId/entries/import",
    {
      bodyLimit: ENTRIES_IMPORT_BODY_LIMIT_BYTES,
      preParsing: [rejectBeforeBodyRead],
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
      const parsedQuery = validateRequest(
        EntriesImportQuerySchema,
        request.query ?? {},
        reply,
        "query",
      );
      if (!parsedQuery.ok) {
        return parsedQuery.response;
      }
      const parsedBody = validateRequest(EntriesImportBodySchema, request.body ?? {}, reply);
      if (!parsedBody.ok) {
        return parsedBody.response;
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const dryRun = isEntriesImportDryRun(parsedQuery.data);

      if (dryRun) {
        const validation = parseMeetingEntriesCsv(db, meeting, parsedBody.data.csv);
        return EntriesImportDryRunResponseSchema.parse({
          dryRun: true,
          valid: validation.valid,
          rowCount: validation.rowCount,
          errors: validation.errors,
        });
      }

      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const importPath = `/api/v1/meetings/${meeting.id}/entries/import`;

      try {
        let importAudit:
          | {
              auditPermission: EntryWriteAuditPermissions["auditAction"];
              programmeLockedOverride: boolean;
              importedRaceNumbers: string[];
            }
          | undefined;
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: importPath,
          body: request.body ?? {},
          apply: () => {
            const outcome = commitParsedEntriesImport(
              db,
              { id: meeting.id, level: meeting.level },
              parsedBody.data.csv,
              request.rbac?.roles ?? [],
            );
            importAudit = {
              auditPermission: outcome.auditPermission,
              programmeLockedOverride: outcome.programmeLockedOverride,
              importedRaceNumbers: outcome.importedRaceNumbers,
            };
            return outcome.response;
          },
          buildAudit: (after) => {
            const audit = requireEntriesImportAudit(importAudit);
            return {
              meetingId: meeting.id,
              actor: auditActorFromOfficialRequest(request, audit.auditPermission),
              action: "entries.import",
              entity: "meeting",
              entityId: meeting.id,
              after: {
                importedCount: after.importedCount,
                importedRaceNumbers: audit.importedRaceNumbers,
                programmeLockedOverride: audit.programmeLockedOverride,
              },
            };
          },
          successStatus: 200,
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        const sent = sendWriteError(reply, error);
        if (sent) {
          return sent;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/v1/categories",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races")],
    },
    async () => {
      return CategoriesListResponseSchema.parse({
        categories: listCategories(options.getDb()),
      });
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/categories",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races"), guards.requireMeetingScope],
    },
    async (request, reply) => {
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const meeting = getMeetingById(options.getDb(), params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }
      return CategoriesListResponseSchema.parse({
        categories: listCategories(options.getDb(), { meetingLevel: meeting.level }),
      });
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/entries",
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
      const showCsaId = includeCsaId(request);
      const entries = listEntriesForMeeting(db, meeting.id).map((row) =>
        toEntryResponse(row, showCsaId),
      );
      return EntriesListResponseSchema.parse({ entries });
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/entries/:entryId",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races"), guards.requireMeetingScope],
    },
    async (request, reply) => {
      const params = validateRequest(MeetingEntryParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      const row = getEntryJoin(db, params.data.meetingId, params.data.entryId);
      if (!row) {
        return sendApiError(reply, 404, "not_found", "Entry not found");
      }
      const body = toEntryResponse(row, includeCsaId(request));
      return includeCsaId(request)
        ? EntryOfficialResponseSchema.parse(body)
        : EntryPublicResponseSchema.parse(body);
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/entries",
    {
      preHandler: [
        attachAuth,
        guards.requireAnyPermission([
          "add_scratch_before_close",
          "add_scratch_after_close",
          "change_category_before_racing",
          "change_category_after_racing",
        ]),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(CreateEntryInputSchema, request.body ?? {}, reply);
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

      const roles = request.rbac!.roles;

      try {
        let writeAudit: EntryWriteAuditPermissions | undefined;
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: `/api/v1/meetings/${meeting.id}/entries`,
          body: request.body ?? {},
          successStatus: 201,
          apply: () => {
            writeAudit = assertCreateEntryStructuralAllowed(
              db,
              roles,
              meeting.id,
              {
                categoryId: parsed.data.categoryId,
                events: parsed.data.events,
              },
              { forImport: false },
            );
            const created = createEntry(db, meeting, parsed.data);
            return toEntryResponse(created, includeCsaId(request));
          },
          buildAudit: (after) => ({
            meetingId: meeting.id,
            actor: auditActorFromOfficialRequest(request, writeAudit!.auditAction),
            action: writeAudit!.logAction,
            entity: "entry",
            entityId: after.id,
            after,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        const sent = sendWriteError(reply, error);
        if (sent) {
          return sent;
        }
        throw error;
      }
    },
  );

  app.patch(
    "/api/v1/meetings/:meetingId/entries/:entryId",
    {
      preHandler: [
        attachAuth,
        guards.requireAnyPermission([
          "add_scratch_before_close",
          "add_scratch_after_close",
          "change_category_before_racing",
          "change_category_after_racing",
        ]),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingEntryParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(UpdateEntryInputSchema, request.body ?? {}, reply);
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

      const { version: bodyVersion, reason, ...fields } = parsed.data;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const showCsaId = includeCsaId(request);
      const roles = request.rbac!.roles;

      try {
        let writeAudit: EntryWriteAuditPermissions | undefined;
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PATCH",
          path: `/api/v1/meetings/${meeting.id}/entries/${params.data.entryId}`,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getEntryJoin(db, meeting.id, params.data.entryId) ?? null,
          apply: (current) => {
            writeAudit = assertEntryPatchAllowed(db, roles, meeting.id, current, fields);
            const updated = applyEntryUpdate(db, meeting, current, current.version, fields);
            if (updated) {
              const change = {
                category: updated.categoryId !== current.categoryId,
                province: updated.provinceOrClub !== current.provinceOrClub,
              };
              // Throwing rolls the whole write back.
              assertNoOfficialRaceAffected(db, updated.id, change);
              assertEntryCorrectionReason(db, updated.id, change, reason);
              rescoreRacesAfterEntryChange(db, updated.id, change);
            }
            return updated ? toEntryResponse(updated, showCsaId) : null;
          },
          buildAudit: (before, after) => ({
            meetingId: meeting.id,
            actor: auditActorFromOfficialRequest(request, writeAudit!.auditAction),
            action: writeAudit!.logAction,
            entity: "entry",
            entityId: params.data.entryId,
            before: toEntryResponse(before, true),
            after: writeAudit!.correctedFields
              ? { ...after, correctedFields: [...writeAudit!.correctedFields] }
              : after,
            reason: reason ?? null,
          }),
          shouldWriteAudit: () => writeAudit?.skipAudit !== true,
          toConflictCurrent: (current) => toEntryResponse(current, showCsaId),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        const sent = sendWriteError(reply, error);
        if (sent) {
          return sent;
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/riders",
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
      const showCsaId = includeCsaId(request);
      const riders = listRidersForMeeting(db, meeting.id).map((row) =>
        toRiderResponse(row, showCsaId),
      );
      return RidersListResponseSchema.parse({ riders });
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/riders/:riderId",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races"), guards.requireMeetingScope],
    },
    async (request, reply) => {
      const params = validateRequest(MeetingRiderParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      if (!riderEnteredInMeeting(db, params.data.meetingId, params.data.riderId)) {
        return sendApiError(reply, 404, "not_found", "Rider not found");
      }
      const rider = getRiderById(db, params.data.riderId);
      if (!rider) {
        return sendApiError(reply, 404, "not_found", "Rider not found");
      }
      const body = toRiderResponse(rider, includeCsaId(request));
      return includeCsaId(request)
        ? RiderOfficialResponseSchema.parse(body)
        : RiderPublicResponseSchema.parse(body);
    },
  );

  app.patch(
    "/api/v1/meetings/:meetingId/riders/:riderId",
    {
      preHandler: [
        attachAuth,
        guards.requireAnyPermission([
          "add_scratch_before_close",
          "add_scratch_after_close",
          "change_category_before_racing",
          "change_category_after_racing",
        ]),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingRiderParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(UpdateRiderInputSchema, request.body ?? {}, reply);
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
      if (!riderEnteredInMeeting(db, meeting.id, params.data.riderId)) {
        return sendApiError(reply, 404, "not_found", "Rider not found");
      }

      const { version: bodyVersion, ...fields } = parsed.data;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const showCsaId = includeCsaId(request);
      const roles = request.rbac!.roles;

      // Load entry before the rider version check so guards see programme lock state for this rider.
      const entryForGuards = getEntryJoinForRider(db, meeting.id, params.data.riderId);

      if (!entryForGuards) {
        return sendApiError(reply, 404, "not_found", "Rider not found");
      }

      try {
        let writeAudit: EntryWriteAuditPermissions | undefined;
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PATCH",
          path: `/api/v1/meetings/${meeting.id}/riders/${params.data.riderId}`,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getRiderById(db, params.data.riderId) ?? null,
          apply: (current) => {
            writeAudit = assertEntryPatchAllowed(db, roles, meeting.id, entryForGuards, fields);
            const updated = applyRiderUpdate(db, current.id, current.version, fields);
            return updated ? toRiderResponse(updated, showCsaId) : null;
          },
          buildAudit: (before, after) => ({
            meetingId: meeting.id,
            actor: auditActorFromOfficialRequest(request, writeAudit!.auditAction),
            action: writeAudit!.logAction,
            entity: "rider",
            entityId: params.data.riderId,
            before: toRiderResponse(before, true),
            after: writeAudit!.correctedFields
              ? { ...after, correctedFields: [...writeAudit!.correctedFields] }
              : after,
          }),
          shouldWriteAudit: () => writeAudit?.skipAudit !== true,
          toConflictCurrent: (current) => toRiderResponse(current, showCsaId),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        const sent = sendWriteError(reply, error);
        if (sent) {
          return sent;
        }
        throw error;
      }
    },
  );
}
