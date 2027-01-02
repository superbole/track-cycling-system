import {
  CreateLapEventInputSchema,
  FinalLapOrderWriteResponseSchema,
  LapEventParamsSchema,
  LapEventWriteResponseSchema,
  PointsRaceEntryResponseSchema,
  PutFinalLapOrderInputSchema,
  PutSprintInputSchema,
  RaceIdParamsSchema,
  SprintNoParamsSchema,
  SprintWriteResponseSchema,
  VoidLapEventInputSchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import {
  executeIdempotentWrite,
  executeVersionedWrite,
  readIdempotencyKey,
  resolveExpectedVersion,
  sendSafeWriteOutcome,
  changedByMessage,
} from "../safe-write/index.js";
import {
  assertCorrectionReason,
  CorrectionReasonRequiredError,
} from "../results/correction-reason.js";
import { PointsRaceError } from "./errors.js";
import {
  applyFinalLapOrderPut,
  applySprintPut,
  buildPointsRaceEntryResponse,
  getFinalLapOrder,
  getSprint,
  insertLapEvent,
  loadPointsRace,
  recomputePointsRaceResults,
  voidLapEvent,
} from "./store.js";

export type RegisterPointsRaceRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

export async function registerPointsRaceRoutes(
  app: FastifyInstance,
  options: RegisterPointsRaceRoutesOptions,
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

  const sendError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof PointsRaceError || error instanceof CorrectionReasonRequiredError) {
      return sendApiError(reply, error.status, error.code, error.message);
    }
    throw error;
  };

  const requireKey = (request: FastifyRequest, reply: FastifyReply): string | undefined => {
    const key = readIdempotencyKey(request);
    if (key === undefined) {
      sendApiError(reply, 400, "idempotency_key_required", "Idempotency-Key header is required");
    }
    return key;
  };

  app.get(
    "/api/v1/races/:raceId/points-race",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("view_races"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      try {
        const body = buildPointsRaceEntryResponse(options.getDb(), params.data.raceId);
        return reply.send(PointsRaceEntryResponseSchema.parse(body));
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.put(
    "/api/v1/races/:raceId/sprints/:sprintNo",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("enter_sprint_places"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(SprintNoParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      const parsed = validateRequest(PutSprintInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) return parsed.response;
      const key = requireKey(request, reply);
      if (key === undefined) return reply;

      const db = options.getDb();
      const { raceId, sprintNo } = params.data;
      const { version: bodyVersion, reason, ...places } = parsed.data;
      try {
        const race = loadPointsRace(db, raceId);
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: key,
          method: "PUT",
          path: `/api/v1/races/${raceId}/sprints/${sprintNo}`,
          body: request.body ?? {},
          expectedVersion: resolveExpectedVersion(request, bodyVersion),
          conflictMessage: changedByMessage(db, "sprint_result", `${raceId}:${sprintNo}`),
          loadCurrent: () => getSprint(db, race, sprintNo),
          apply: (current) => {
            assertCorrectionReason(db, raceId, reason);
            const saved = applySprintPut(db, race, current, places);
            if (!saved) return null;
            return SprintWriteResponseSchema.parse({
              ...saved,
              resultsVersion: recomputePointsRaceResults(db, raceId),
            });
          },
          buildAudit: (before, after) => ({
            meetingId: race.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "enter_sprint_places"),
            action: "sprint.put",
            entity: "sprint_result",
            entityId: `${raceId}:${sprintNo}`,
            before,
            after,
            reason: reason ?? null,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/races/:raceId/lap-events",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("record_lap_gain_loss"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      const parsed = validateRequest(CreateLapEventInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) return parsed.response;
      const key = requireKey(request, reply);
      if (key === undefined) return reply;

      const db = options.getDb();
      const { raceId } = params.data;
      try {
        const race = loadPointsRace(db, raceId);
        const actor = auditActorFromOfficialRequest(request, "record_lap_gain_loss");
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: key,
          method: "POST",
          path: `/api/v1/races/${raceId}/lap-events`,
          body: request.body ?? {},
          successStatus: 201,
          apply: () => {
            assertCorrectionReason(db, raceId, parsed.data.reason);
            const event = insertLapEvent(
              db,
              race,
              {
                entryId: parsed.data.entryId,
                delta: parsed.data.delta,
                lapNo: parsed.data.lapNo ?? null,
              },
              actor.role,
            );
            return LapEventWriteResponseSchema.parse({
              ...event,
              resultsVersion: recomputePointsRaceResults(db, raceId),
            });
          },
          buildAudit: (after) => ({
            meetingId: race.meetingId,
            raceId,
            actor,
            action: "lap_event.create",
            entity: "lap_event",
            entityId: after.id,
            after,
            reason: parsed.data.reason ?? null,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/races/:raceId/lap-events/:lapEventId/void",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("record_lap_gain_loss"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(LapEventParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      const parsed = validateRequest(VoidLapEventInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) return parsed.response;
      const key = requireKey(request, reply);
      if (key === undefined) return reply;

      const db = options.getDb();
      const { raceId, lapEventId } = params.data;
      try {
        const race = loadPointsRace(db, raceId);
        const actor = auditActorFromOfficialRequest(request, "record_lap_gain_loss");
        let before: unknown;
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: key,
          method: "POST",
          path: `/api/v1/races/${raceId}/lap-events/${lapEventId}/void`,
          body: request.body ?? {},
          apply: () => {
            assertCorrectionReason(db, raceId, parsed.data.reason);
            const result = voidLapEvent(db, race, lapEventId);
            before = result.before;
            return LapEventWriteResponseSchema.parse({
              ...result.after,
              resultsVersion: recomputePointsRaceResults(db, raceId),
            });
          },
          buildAudit: (after) => ({
            meetingId: race.meetingId,
            raceId,
            actor,
            action: "lap_event.void",
            entity: "lap_event",
            entityId: lapEventId,
            before,
            after,
            reason: parsed.data.reason ?? null,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.put(
    "/api/v1/races/:raceId/final-lap-order",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("enter_points_final_lap_order"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      const parsed = validateRequest(PutFinalLapOrderInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) return parsed.response;
      const key = requireKey(request, reply);
      if (key === undefined) return reply;

      const db = options.getDb();
      const { raceId } = params.data;
      try {
        const race = loadPointsRace(db, raceId);
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: key,
          method: "PUT",
          path: `/api/v1/races/${raceId}/final-lap-order`,
          body: request.body ?? {},
          expectedVersion: resolveExpectedVersion(request, parsed.data.version),
          conflictMessage: changedByMessage(db, "final_lap_order", raceId),
          loadCurrent: () => getFinalLapOrder(db, raceId),
          apply: (current) => {
            assertCorrectionReason(db, raceId, parsed.data.reason);
            const saved = applyFinalLapOrderPut(db, race, current.version, parsed.data.entryIds);
            if (!saved) return null;
            return FinalLapOrderWriteResponseSchema.parse({
              ...saved,
              resultsVersion: recomputePointsRaceResults(db, raceId),
            });
          },
          buildAudit: (before, after) => ({
            meetingId: race.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "enter_points_final_lap_order"),
            action: "final_lap_order.put",
            entity: "final_lap_order",
            entityId: raceId,
            before,
            after,
            reason: parsed.data.reason ?? null,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );
}
