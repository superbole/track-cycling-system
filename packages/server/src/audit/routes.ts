import { AuditListQuerySchema, AuditListResponseSchema } from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  requireSystemAdmin,
  sessionOrIpKey,
  type ResolveAuth,
} from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { listAuditEntries } from "./list.js";

export type RegisterAuditRoutesOptions = {
  db: SqliteDatabase;
  resolveAuth: ResolveAuth;
  /** When set, audit rate limits key on session id (fallback IP). */
  sessionSecret?: string;
};

function sendBadRequest(reply: FastifyReply, message: string): FastifyReply {
  return reply.status(400).send({
    error: {
      code: "bad_request",
      message,
    },
  });
}

function formatQueryError(error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}): string {
  // Zod always supplies at least one issue on safeParse failure.
  const first = error.issues[0]!;
  const path = first.path.map(String).join(".") || "query";
  return `${path}: ${first.message}`;
}

/** GET /api/v1/admin/audit — System Admin only (SPEC.md 6.2, 8.3). */
export async function registerAuditRoutes(
  app: FastifyInstance,
  options: RegisterAuditRoutesOptions,
): Promise<void> {
  const { db, resolveAuth, sessionSecret } = options;

  app.get(
    "/api/v1/admin/audit",
    {
      config: {
        rateLimit: {
          max: 120,
          timeWindow: "1 minute",
          ...(sessionSecret
            ? {
                keyGenerator: (request: FastifyRequest) =>
                  sessionOrIpKey(request, sessionSecret),
              }
            : {}),
        },
      },
      preHandler: async (request, reply) => {
        const auth = await resolveAuth(request);
        if (auth) {
          request.auth = auth;
        } else {
          delete request.auth;
        }
        await requireSystemAdmin(request, reply);
      },
    },
    async (request, reply) => {
      const parsed = AuditListQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return sendBadRequest(reply, formatQueryError(parsed.error));
      }

      const query = parsed.data;
      const filter: Parameters<typeof listAuditEntries>[1] = {};

      if (query.meeting_id !== undefined) filter.meetingId = query.meeting_id;
      if (query.race_id !== undefined) filter.raceId = query.race_id;
      if (query.action !== undefined) filter.action = query.action;
      if (query.entity !== undefined) filter.entity = query.entity;
      if (query.entity_id !== undefined) filter.entityId = query.entity_id;
      if (query.actor_role !== undefined) filter.actorRole = query.actor_role;
      // from/to are UTC ISO-8601 and compared as strings against AuditLog.at (UTC).
      if (query.from !== undefined) filter.from = query.from;
      if (query.to !== undefined) filter.to = query.to;
      if (query.limit !== undefined) filter.limit = query.limit;
      if (query.offset !== undefined) filter.offset = query.offset;

      return AuditListResponseSchema.parse(listAuditEntries(db, filter));
    },
  );
}
