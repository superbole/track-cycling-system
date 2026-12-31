import {
  CreateRaceInputSchema,
  CreateRacesBatchInputSchema,
  CreateRacesBatchResponseSchema,
  MeetingIdParamsSchema,
  RaceIdParamsSchema,
  RaceResponseSchema,
  RacesListResponseSchema,
  ReorderRacesInputSchema,
  ShortenRaceInputSchema,
  UpdateRaceInputSchema,
  UpdateRaceStatusInputSchema,
  canPerform,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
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
} from "../safe-write/index.js";
import { RaceWriteError } from "./errors.js";
import {
  applyRaceShorten,
  applyRaceStatusUpdate,
  applyProgrammeReorder,
  applyRaceUpdate,
  createRace,
  getRaceById,
  listRacesForMeeting,
  toRaceResponse,
} from "./store.js";
import { statusPermissionFor } from "./status-permission.js";
import { registerProgrammeImportRoutes } from "./import-routes.js";

export type RegisterRaceRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

export async function registerRaceRoutes(
  app: FastifyInstance,
  options: RegisterRaceRoutesOptions,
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

  const sendRaceError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof RaceWriteError) {
      return sendApiError(reply, error.status, error.code, error.message);
    }
    throw error;
  };

  app.get(
    "/api/v1/meetings/:meetingId/races",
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
      const races = listRacesForMeeting(db, params.data.meetingId).map(toRaceResponse);
      return RacesListResponseSchema.parse({ races });
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/races",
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
      const parsed = validateRequest(CreateRaceInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(reply, 400, "bad_request", "Idempotency-Key header is required");
      }

      const db = options.getDb();
      const meetingId = params.data.meetingId;
      const path = `/api/v1/meetings/${meetingId}/races`;

      try {
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path,
          body: request.body ?? {},
          successStatus: 201,
          apply: () => createRace(db, meetingId, parsed.data),
          buildAudit: (after) => ({
            meetingId,
            raceId: after.id,
            actor: auditActorFromOfficialRequest(request, "build_programme_before_publication"),
            action: "race.create",
            entity: "race",
            entityId: after.id,
            after,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/races/batch",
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
      const parsed = validateRequest(CreateRacesBatchInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(reply, 400, "bad_request", "Idempotency-Key header is required");
      }

      const db = options.getDb();
      const meetingId = params.data.meetingId;

      try {
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: `/api/v1/meetings/${meetingId}/races/batch`,
          body: request.body ?? {},
          successStatus: 201,
          // Runs inside one transaction: any failing race rolls the whole batch back.
          apply: () =>
            CreateRacesBatchResponseSchema.parse({
              races: parsed.data.races.map((input) => createRace(db, meetingId, input)),
            }),
          buildAudit: (after) => ({
            meetingId,
            actor: auditActorFromOfficialRequest(request, "build_programme_before_publication"),
            action: "race.create_batch",
            entity: "meeting",
            entityId: meetingId,
            after: {
              createdCount: after.races.length,
              races: after.races.map((race) => ({
                id: race.id,
                eventNo: race.eventNo,
                raceGroup: race.raceGroup,
              })),
            },
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/races/reorder",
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
      const parsed = validateRequest(ReorderRacesInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const db = options.getDb();
      const meetingId = params.data.meetingId;
      if (!getMeetingById(db, meetingId)) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      let before: { id: string; eventNo: number }[] = [];
      try {
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: `/api/v1/meetings/${meetingId}/races/reorder`,
          body: request.body ?? {},
          apply: () => {
            const result = applyProgrammeReorder(db, meetingId, parsed.data);
            before = result.before.map((race) => ({ id: race.id, eventNo: race.eventNo }));
            return RacesListResponseSchema.parse({ races: result.after });
          },
          buildAudit: ({ races }) => ({
            meetingId,
            actor: auditActorFromOfficialRequest(request, "build_programme_before_publication"),
            action: "race.reorder",
            entity: "meeting",
            entityId: meetingId,
            before,
            after: races.map((race) => ({ id: race.id, eventNo: race.eventNo })),
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );

  app.get(
    "/api/v1/races/:raceId",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("view_races"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const row = getRaceById(options.getDb(), params.data.raceId);
      if (!row) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }
      return reply.send(RaceResponseSchema.parse(toRaceResponse(row)));
    },
  );

  app.patch(
    "/api/v1/races/:raceId",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("build_programme_before_publication"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }

      const parsed = validateRequest(UpdateRaceInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const db = options.getDb();
      const raceId = params.data.raceId;
      const existing = getRaceById(db, raceId);
      if (!existing) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }

      const { version: bodyVersion, ...fields } = parsed.data;
      if (Object.keys(fields).length === 0) {
        return sendApiError(reply, 400, "bad_request", "At least one race field is required");
      }

      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const path = `/api/v1/races/${raceId}`;

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PATCH",
          path,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getRaceById(db, raceId) ?? null,
          apply: (current) => applyRaceUpdate(db, raceId, current.version, fields),
          buildAudit: (before, after) => ({
            meetingId: before.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "build_programme_before_publication"),
            action: "race.update",
            entity: "race",
            entityId: raceId,
            before: toRaceResponse(before),
            after,
          }),
          toConflictCurrent: (current) => toRaceResponse(current),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/races/:raceId/shorten",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("change_distances_after_publication"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }

      const parsed = validateRequest(ShortenRaceInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(reply, 400, "bad_request", "Idempotency-Key header is required");
      }

      const db = options.getDb();
      const raceId = params.data.raceId;
      const existing = getRaceById(db, raceId);
      if (!existing) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }
      const { version: bodyVersion, reason, ...distanceFields } = parsed.data;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const path = `/api/v1/races/${raceId}/shorten`;

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getRaceById(db, raceId) ?? null,
          apply: (current) =>
            applyRaceShorten(db, raceId, current.version, {
              ...distanceFields,
              reason,
            }),
          buildAudit: (before, after) => ({
            meetingId: before.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "change_distances_after_publication"),
            action: "race.shorten",
            entity: "race",
            entityId: raceId,
            before: {
              distanceValue: before.distanceValue,
              distanceUnit: before.distanceUnit,
              laps: before.laps,
              riddenDistanceM: before.riddenDistanceM,
              sprintIntervalLaps: before.sprintIntervalLaps,
            },
            after: {
              distanceValue: after.distanceValue,
              distanceUnit: after.distanceUnit,
              laps: after.laps,
              riddenDistanceM: after.riddenDistanceM,
              sprintIntervalLaps: after.sprintIntervalLaps,
            },
            reason,
          }),
          toConflictCurrent: (current) => toRaceResponse(current),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );

  app.patch(
    "/api/v1/races/:raceId/status",
    {
      preHandler: [attachAuth, guards.attachRoles, guards.requireRaceMeetingScope],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }

      const parsed = validateRequest(UpdateRaceStatusInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const roles = request.rbac?.roles ?? [];
      const permission = statusPermissionFor(parsed.data.status);
      if (!canPerform(roles, permission)) {
        return sendApiError(reply, 403, "forbidden", "Not permitted to change race status");
      }

      const rawKey = readIdempotencyKey(request);
      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const db = options.getDb();
      const raceId = params.data.raceId;
      const existing = getRaceById(db, raceId);
      if (!existing) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }

      const meeting = getMeetingById(db, existing.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const { version: bodyVersion, ...statusFields } = parsed.data;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);
      const path = `/api/v1/races/${raceId}/status`;

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PATCH",
          path,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getRaceById(db, raceId) ?? null,
          apply: (current) =>
            applyRaceStatusUpdate(db, raceId, current.version, statusFields, {
              roles: [...roles],
              meeting,
            }),
          buildAudit: (before, after) => ({
            meetingId: before.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, permission),
            action: "race.status",
            entity: "race",
            entityId: raceId,
            before: { status: before.status, cancelReason: before.cancelReason },
            after: {
              status: after.status,
              cancelReason: after.cancelReason,
              ...(statusFields.acknowledgeWarnings ? { acknowledgedWarnings: true } : {}),
            },
            ...(after.cancelReason ? { reason: after.cancelReason } : {}),
          }),
          toConflictCurrent: (current) => toRaceResponse(current),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );

  await registerProgrammeImportRoutes(app, options, guards, attachAuth, sendRaceError);
}
