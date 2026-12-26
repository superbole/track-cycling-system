import {
  IdempotencyKeySchema,
  MeetingIdParamsSchema,
  MeetingResponseSchema,
  UpdateMeetingInputSchema,
  decidePermission,
  type MeetingResponse,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  MeetingUpdateError,
  applyMeetingUpdate,
  getMeetingById,
  type MeetingRow,
  type ResolveAuth,
} from "../auth/index.js";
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
};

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
    version: meeting.version,
  });
}

function auditActorFromRequest(
  request: FastifyRequest,
  action: "view_races" | "edit_meeting_before_publication",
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

/**
 * Meeting read/update routes that use RBAC + safe writes (SPEC.md 6.1, 6.2).
 * PATCH is the first production consumer of optimistic locking / idempotency (#31).
 */
export async function registerMeetingRoutes(
  app: FastifyInstance,
  options: RegisterMeetingRoutesOptions,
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
        guards.requirePermission("edit_meeting_before_publication"),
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
      if (rawKey !== undefined) {
        const keyParsed = IdempotencyKeySchema.safeParse(rawKey);
        if (!keyParsed.success) {
          return sendApiError(
            reply,
            400,
            "bad_request",
            "Idempotency-Key must be 1–128 printable ASCII characters without spaces",
          );
        }
      }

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
            actor: auditActorFromRequest(request, "edit_meeting_before_publication"),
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
}
