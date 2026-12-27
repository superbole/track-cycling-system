import {
  canPerform,
  MeetingIdParamsSchema,
  MeetingResponseSchema,
  UpdateMeetingInputSchema,
  type MeetingResponse,
  type PermissionAction,
  type UpdateMeetingInput,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import {
  MeetingUpdateError,
  PublishMeetingError,
  applyMeetingUpdate,
  getMeetingById,
  publishMeeting,
  type MeetingRow,
  type ResolveAuth,
} from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import {
  executeVersionedWrite,
  readIdempotencyKey,
  resolveExpectedVersion,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";

export type RegisterMeetingRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

function meetingPatchAuditPermission(
  fields: Omit<UpdateMeetingInput, "version">,
): PermissionAction {
  const keys = Object.keys(fields).filter(
    (key) => key !== "version" && fields[key as keyof typeof fields] !== undefined,
  );
  if (keys.length === 1 && keys[0] === "startListUseRailSides") {
    return "manage_start_list";
  }
  return "edit_meeting_before_publication";
}

function meetingToResponse(meeting: MeetingRow): MeetingResponse {
  return MeetingResponseSchema.parse({
    id: meeting.id,
    name: meeting.name,
    startDate: meeting.startDate,
    endDate: meeting.endDate,
    venue: meeting.venue,
    trackLengthM: meeting.trackLengthM,
    level: meeting.level,
    province: meeting.province,
    publishedAt: meeting.publishedAt,
    closedAt: meeting.closedAt,
    startListUseRailSides: Boolean(meeting.startListUseRailSides),
    version: meeting.version,
  });
}

/**
 * Meeting read/update routes that use RBAC + safe writes (SPEC.md 6.1, 6.2).
 * PATCH is the first production consumer of optimistic locking / idempotency (#31).
 */
export async function registerMeetingRoutes(
  app: FastifyInstance,
  options: RegisterMeetingRoutesOptions,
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

  const requireMeetingPatchPermission: preHandlerHookHandler = async (request, reply) => {
    if (!request.rbac) {
      return sendApiError(reply, 401, "unauthorized", "Authentication required");
    }
    let action: PermissionAction = "edit_meeting_before_publication";
    const parsed = UpdateMeetingInputSchema.safeParse(request.body ?? {});
    if (parsed.success) {
      const keys = Object.keys(parsed.data).filter(
        (key) => key !== "version" && parsed.data[key as keyof typeof parsed.data] !== undefined,
      );
      if (keys.length === 1 && keys[0] === "startListUseRailSides") {
        action = "manage_start_list";
      }
    }
    if (!canPerform(request.rbac!.roles, action)) {
      return sendApiError(
        reply,
        403,
        "forbidden",
        "You do not have permission to perform this action",
      );
    }
  };

  app.get(
    "/api/v1/meetings/:meetingId",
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
      return reply.send(meetingToResponse(meeting));
    },
  );

  app.patch(
    "/api/v1/meetings/:meetingId",
    {
      // Permissions (RBAC) first — before idempotency or version (SPEC.md 6.1).
      preHandler: [
        attachAuth,
        guards.attachRoles,
        requireMeetingPatchPermission,
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }

      const parsed = validateRequest(UpdateMeetingInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const patch = parsed.data;
      const { version: bodyVersion, ...fields } = patch;
      if (Object.keys(fields).length === 0) {
        return sendApiError(reply, 400, "bad_request", "At least one meeting field is required");
      }

      const rawKey = readIdempotencyKey(request);

      const db = options.getDb();
      const meetingId = params.data.meetingId;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const path = `/api/v1/meetings/${meetingId}`;

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PATCH",
          path,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getMeetingById(db, meetingId) ?? null,
          apply: (current) => {
            const updated = applyMeetingUpdate(db, meetingId, current.version, fields);
            return updated ? meetingToResponse(updated) : null;
          },
          buildAudit: (before, after) => ({
            meetingId,
            actor: auditActorFromOfficialRequest(request, meetingPatchAuditPermission(fields)),
            action: "meeting.update",
            entity: "meeting",
            entityId: meetingId,
            before: meetingToResponse(before),
            after,
          }),
          toConflictCurrent: (current) => meetingToResponse(current),
        });

        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        if (error instanceof MeetingUpdateError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/publish",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("build_programme_before_publication"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }

      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(reply, 400, "bad_request", "Idempotency-Key header is required");
      }

      const db = options.getDb();
      const meetingId = params.data.meetingId;
      const current = getMeetingById(db, meetingId);
      if (!current) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const bodyVersion =
        typeof request.body === "object" &&
        request.body !== null &&
        "version" in request.body &&
        typeof (request.body as { version: unknown }).version === "number"
          ? (request.body as { version: number }).version
          : undefined;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const path = `/api/v1/meetings/${meetingId}/publish`;

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getMeetingById(db, meetingId) ?? null,
          apply: (before) => publishMeeting(db, meetingId, before.version),
          buildAudit: (before, after) => ({
            meetingId,
            actor: auditActorFromOfficialRequest(request, "build_programme_before_publication"),
            action: "meeting.publish",
            entity: "meeting",
            entityId: meetingId,
            before: { publishedAt: before.publishedAt },
            after: { publishedAt: after.publishedAt },
          }),
          toConflictCurrent: (row) => meetingToResponse(row),
        });

        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        if (error instanceof PublishMeetingError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );
}
