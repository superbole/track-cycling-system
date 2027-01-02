import {
  RaceIdParamsSchema,
  RaceResultsResponseSchema,
  RecordSignOffResponseSchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { canViewCsaId } from "../entries/privacy.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import {
  executeIdempotentWrite,
  readIdempotencyKey,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import { RaceWriteError } from "../races/errors.js";
import { getRaceById } from "../races/store.js";
import { buildRaceResultsResponse, signOffRecordFlags } from "./store.js";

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
        const body = buildRaceResultsResponse(db, race.id);
        // The skipped-province note is for officials, never the live screen (SPEC.md 4.4, #574).
        if (!canViewCsaId(request.rbac?.roles ?? [])) {
          delete body.recordCheck.provincialMessage;
        }
        return reply.send(RaceResultsResponseSchema.parse(body));
      } catch (error) {
        if (error instanceof RaceWriteError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/v1/races/:raceId/record-sign-off",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("sign_off_record_flags"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const key = readIdempotencyKey(request);
      if (key === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }
      const db = options.getDb();
      const { raceId } = params.data;
      const race = getRaceById(db, raceId);
      if (!race) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }
      try {
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: key,
          method: "POST",
          path: `/api/v1/races/${raceId}/record-sign-off`,
          body: request.body ?? {},
          apply: () =>
            RecordSignOffResponseSchema.parse({ raceId, ...signOffRecordFlags(db, raceId) }),
          buildAudit: (after) => ({
            meetingId: race.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "sign_off_record_flags"),
            action: "record_flags.sign_off",
            entity: "race_result",
            entityId: raceId,
            after,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        if (error instanceof RaceWriteError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );
}
