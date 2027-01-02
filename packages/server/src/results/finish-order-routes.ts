import {
  FinishOrderResponseSchema,
  PutFinishOrderInputSchema,
  PutWinnerTimeInputSchema,
  RaceIdParamsSchema,
  canPerform,
  type PermissionAction,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { RaceWriteError } from "../races/errors.js";
import {
  executeVersionedWrite,
  readIdempotencyKey,
  resolveExpectedVersion,
  sendSafeWriteOutcome,
  changedByMessage,
  lastWriterRole,
} from "../safe-write/index.js";
import { assertCorrectionReason, CorrectionReasonRequiredError } from "./correction-reason.js";
import {
  applyFinishOrderPut,
  applyWinnerTimePut,
  getResultsRaceState,
  toFinishOrderResponse,
} from "./finish-order-store.js";

export type RegisterFinishOrderRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

/**
 * Scratch / 1500m result entry (SPEC.md 6.2 Scoring):
 * finishing order with draws, and the winner's time as integer milliseconds.
 */
export async function registerFinishOrderRoutes(
  app: FastifyInstance,
  options: RegisterFinishOrderRoutesOptions,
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

  const sendResultsError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof RaceWriteError || error instanceof CorrectionReasonRequiredError) {
      return sendApiError(reply, error.status, error.code, error.message);
    }
    throw error;
  };

  /** The saved copy plus the role behind each part, for the conflict message (SPEC.md 6.4). */
  const currentCopy = (db: SqliteDatabase, raceId: string) => ({
    ...toFinishOrderResponse(db, raceId),
    finishOrderChangedByRole: lastWriterRole(db, "finish_order", raceId),
    winnerTimeChangedByRole: lastWriterRole(db, "winner_time", raceId),
  });

  const snapshot = (db: SqliteDatabase, raceId: string) => {
    const current = toFinishOrderResponse(db, raceId);
    return {
      finishOrder: current.entries,
      winnerTime: current.winnerTime,
      finishOrderVersion: current.finishOrderVersion,
      winnerTimeVersion: current.winnerTimeVersion,
    };
  };

  app.get(
    "/api/v1/races/:raceId/finish-order",
    {
      preHandler: [
        attachAuth,
        guards.attachRoles,
        guards.requirePermission("view_races"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      try {
        const body = currentCopy(options.getDb(), params.data.raceId);
        return reply.send(FinishOrderResponseSchema.parse(body));
      } catch (error) {
        return sendResultsError(reply, error);
      }
    },
  );

  app.put(
    "/api/v1/races/:raceId/finish-order",
    {
      preHandler: [
        attachAuth,
        guards.attachRoles,
        guards.requirePermission("enter_finishing_order"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(PutFinishOrderInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const db = options.getDb();
      const raceId = params.data.raceId;
      const race = getResultsRaceState(db, raceId);
      if (!race) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }
      const { version: bodyVersion, reason, ...body } = parsed.data;
      const rawKey = readIdempotencyKey(request);
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      let before = snapshot(db, raceId);

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PUT",
          path: `/api/v1/races/${raceId}/finish-order`,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => {
            const state = getResultsRaceState(db, raceId);
            return state ? { version: state.finishOrderVersion } : null;
          },
          apply: (current) => {
            assertCorrectionReason(db, raceId, reason);
            before = snapshot(db, raceId);
            return applyFinishOrderPut(db, raceId, current.version, body);
          },
          buildAudit: () => ({
            meetingId: race.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "enter_finishing_order"),
            action: "finish_order.put",
            entity: "finish_order",
            entityId: raceId,
            before: { finishOrder: before.finishOrder, version: before.finishOrderVersion },
            after: snapshot(db, raceId).finishOrder,
            reason: reason ?? null,
          }),
          conflictMessage: changedByMessage(db, "finish_order", raceId),
          toConflictCurrent: () => currentCopy(db, raceId),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendResultsError(reply, error);
      }
    },
  );

  app.put(
    "/api/v1/races/:raceId/winner-time",
    {
      preHandler: [
        attachAuth,
        guards.attachRoles,
        guards.requireAnyPermission(["enter_manual_1500m_times", "enter_finishing_order"]),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(PutWinnerTimeInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const db = options.getDb();
      const raceId = params.data.raceId;
      const race = getResultsRaceState(db, raceId);
      if (!race) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }
      // 1500m times may also be entered by the Race Secretary from timesheets (SPEC.md 5.6).
      // Other disciplines follow the finishing-order permission.
      const permission: PermissionAction =
        race.discipline === "1500m" ? "enter_manual_1500m_times" : "enter_finishing_order";
      if (!canPerform(request.rbac?.roles ?? [], permission)) {
        return sendApiError(reply, 403, "forbidden", "Not permitted to enter this winner's time");
      }
      const { version: bodyVersion, reason, ...body } = parsed.data;
      const rawKey = readIdempotencyKey(request);
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      let before = snapshot(db, raceId);

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PUT",
          path: `/api/v1/races/${raceId}/winner-time`,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => {
            const state = getResultsRaceState(db, raceId);
            return state ? { version: state.winnerTimeVersion } : null;
          },
          apply: (current) => {
            assertCorrectionReason(db, raceId, reason);
            before = snapshot(db, raceId);
            return applyWinnerTimePut(db, raceId, current.version, body);
          },
          buildAudit: () => ({
            meetingId: race.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, permission),
            action: "winner_time.put",
            entity: "winner_time",
            entityId: raceId,
            before: { winnerTime: before.winnerTime, version: before.winnerTimeVersion },
            after: snapshot(db, raceId).winnerTime,
            reason: reason ?? null,
          }),
          conflictMessage: changedByMessage(db, "winner_time", raceId),
          toConflictCurrent: () => currentCopy(db, raceId),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendResultsError(reply, error);
      }
    },
  );
}
