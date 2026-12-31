import { RaceIdParamsSchema, RaceResultsResponseSchema } from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { RaceWriteError } from "../races/errors.js";
import { getRaceById } from "../races/store.js";
import { buildRaceResultsResponse } from "./store.js";

export type RegisterResultsRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

export async function registerResultsRoutes(
  app: FastifyInstance,
  options: RegisterResultsRoutesOptions,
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
    "/api/v1/races/:raceId/results",
    { preHandler: [attachAuth, guards.requirePermission("view_races")] },
    async (request, reply) => {
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      const race = getRaceById(db, params.data.raceId);
      if (!race) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }
      if (request.auth?.kind === "official" && request.auth.meetingId !== race.meetingId) {
        return sendApiError(reply, 403, "forbidden", "Race is outside your meeting scope");
      }
      try {
        return reply.send(RaceResultsResponseSchema.parse(buildRaceResultsResponse(db, race.id)));
      } catch (error) {
        if (error instanceof RaceWriteError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );
}
