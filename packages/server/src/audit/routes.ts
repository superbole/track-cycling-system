import { AuditListResponseSchema } from "@tcs/shared";
import type { FastifyInstance } from "fastify";
import { requireSystemAdmin, type ResolveAuth } from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { listAuditEntries } from "./list.js";

export type RegisterAuditRoutesOptions = {
  db: SqliteDatabase;
  resolveAuth: ResolveAuth;
};

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readOptionalInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

/** GET /api/v1/admin/audit — System Admin only (SPEC.md 6.2, 8.3). */
export async function registerAuditRoutes(
  app: FastifyInstance,
  options: RegisterAuditRoutesOptions,
): Promise<void> {
  const { db, resolveAuth } = options;

  app.get(
    "/api/v1/admin/audit",
    {
      config: {
        rateLimit: {
          max: 120,
          timeWindow: "1 minute",
        },
      },
      preHandler: async (request, reply) => {
        request.auth = await resolveAuth(request);
        await requireSystemAdmin(request, reply);
      },
    },
    async (request) => {
      const query = request.query as Record<string, unknown>;
      const filter: Parameters<typeof listAuditEntries>[1] = {};

      const meetingId = readOptionalString(query.meeting_id);
      if (meetingId !== undefined) filter.meetingId = meetingId;
      const raceId = readOptionalString(query.race_id);
      if (raceId !== undefined) filter.raceId = raceId;
      const action = readOptionalString(query.action);
      if (action !== undefined) filter.action = action;
      const entity = readOptionalString(query.entity);
      if (entity !== undefined) filter.entity = entity;
      const entityId = readOptionalString(query.entity_id);
      if (entityId !== undefined) filter.entityId = entityId;
      const actorRole = readOptionalString(query.actor_role);
      if (actorRole !== undefined) filter.actorRole = actorRole;
      const from = readOptionalString(query.from);
      if (from !== undefined) filter.from = from;
      const to = readOptionalString(query.to);
      if (to !== undefined) filter.to = to;
      const limit = readOptionalInt(query.limit);
      if (limit !== undefined) filter.limit = limit;
      const offset = readOptionalInt(query.offset);
      if (offset !== undefined) filter.offset = offset;

      return AuditListResponseSchema.parse(listAuditEntries(db, filter));
    },
  );
}
