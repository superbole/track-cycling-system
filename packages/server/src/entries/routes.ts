import {
  CategoriesListResponseSchema,
  CreateEntryInputSchema,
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
  decidePermission,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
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
  listEntriesForMeeting,
  listRidersForMeeting,
  riderEnteredInMeeting,
  toEntryResponse,
  toRiderResponse,
} from "./store.js";

export type RegisterEntryRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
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

function auditActorFromRequest(
  request: FastifyRequest,
  action: "add_scratch_before_close" | "view_races",
): {
  tokenId?: string | null;
  role: string;
  name?: string | null;
} {
  const auth = request.auth;
  const rbac = request.rbac;
  if (!auth) {
    return { role: "unknown" };
  }
  if (auth.kind === "system_admin") {
    return { role: "system_admin", tokenId: null };
  }
  const decision = rbac ? decidePermission(rbac.roles, action) : { allowed: false as const };
  const role = decision.allowed ? decision.via : (rbac?.roles[0] ?? "official");
  return { role, tokenId: auth.tokenId };
}

function sendWriteError(reply: FastifyReply, error: unknown): FastifyReply | undefined {
  if (error instanceof EntryWriteError) {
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
  const guards = createRbacGuards(options.getDb);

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
        guards.requirePermission("add_scratch_before_close"),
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

      try {
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: `/api/v1/meetings/${meeting.id}/entries`,
          body: request.body ?? {},
          successStatus: 201,
          apply: () => {
            const created = createEntry(db, meeting, parsed.data);
            return toEntryResponse(created, includeCsaId(request));
          },
          buildAudit: (after) => ({
            meetingId: meeting.id,
            actor: auditActorFromRequest(request, "add_scratch_before_close"),
            action: "entry.create",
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
        guards.requirePermission("add_scratch_before_close"),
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

      const { version: bodyVersion, ...fields } = parsed.data;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const showCsaId = includeCsaId(request);

      try {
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
            const updated = applyEntryUpdate(db, meeting, current.id, current.version, fields);
            return updated ? toEntryResponse(updated, showCsaId) : null;
          },
          buildAudit: (before, after) => ({
            meetingId: meeting.id,
            actor: auditActorFromRequest(request, "add_scratch_before_close"),
            action: "entry.update",
            entity: "entry",
            entityId: params.data.entryId,
            before: toEntryResponse(before, true),
            after,
          }),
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
        guards.requirePermission("add_scratch_before_close"),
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

      try {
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
            const updated = applyRiderUpdate(db, current.id, current.version, fields);
            return updated ? toRiderResponse(updated, showCsaId) : null;
          },
          buildAudit: (before, after) => ({
            meetingId: meeting.id,
            actor: auditActorFromRequest(request, "add_scratch_before_close"),
            action: "rider.update",
            entity: "rider",
            entityId: params.data.riderId,
            before: toRiderResponse(before, true),
            after,
          }),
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
