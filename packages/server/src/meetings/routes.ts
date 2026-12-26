import {
  MeetingResponseSchema,
  UpdateMeetingInputSchema,
  type MeetingResponse,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  applyMeetingUpdate,
  getMeetingById,
  type MeetingRow,
  type ResolveAuth,
} from "../auth/index.js";
import { createRbacGuards } from "../rbac/index.js";
import type { SqliteDatabase } from "../db/open.js";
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

function formatZodError(error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}): string {
  const first = error.issues[0]!;
  const path = first.path.map(String).join(".") || "body";
  return `${path}: ${first.message}`;
}

function auditActorFromRequest(request: FastifyRequest): {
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
  const role = rbac?.roles[0] ?? "official";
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
    void reply.status(401).send({
      error: { code: "unauthorized", message: "Authentication required" },
    });
  };

  app.get(
    "/api/v1/meetings/:meetingId",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races")],
    },
    async (request, reply) => {
      const meetingId = (request.params as { meetingId: string }).meetingId;
      const meeting = getMeetingById(options.getDb(), meetingId);
      if (!meeting) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Meeting not found" },
        });
      }
      return reply.send(meetingToResponse(meeting));
    },
  );

  app.patch(
    "/api/v1/meetings/:meetingId",
    {
      // Permissions (RBAC) first — before idempotency or version (SPEC.md 6.1).
      preHandler: [attachAuth, guards.requirePermission("edit_meeting_before_publication")],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const meetingId = (request.params as { meetingId: string }).meetingId;
      const parsed = UpdateMeetingInputSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({
          error: { code: "bad_request", message: formatZodError(parsed.error) },
        });
      }

      const patch = parsed.data;
      const { version: bodyVersion, ...fields } = patch;
      if (Object.keys(fields).length === 0) {
        return reply.status(400).send({
          error: { code: "bad_request", message: "At least one meeting field is required" },
        });
      }

      const db = options.getDb();
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const path = `/api/v1/meetings/${meetingId}`;

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: readIdempotencyKey(request),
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
            actor: auditActorFromRequest(request),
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
        const message = error instanceof Error ? error.message : "Unable to update meeting";
        return reply.status(400).send({
          error: { code: "bad_request", message },
        });
      }
    },
  );
}
