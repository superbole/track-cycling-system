import {
  PutStartListInputSchema,
  RaceEntryParamsSchema,
  RaceIdParamsSchema,
  StartListRaceVersionInputSchema,
  StartListResponseSchema,
  UpdateStartListRiderStatusInputSchema,
  permissionForRiderStatus,
  RIDER_STATUS_PERMISSION_ACTIONS,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { canViewCsaId } from "../entries/privacy.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { RaceWriteError } from "../races/errors.js";
import {
  assertCorrectionReason,
  CorrectionReasonRequiredError,
} from "../results/correction-reason.js";
import { getRaceById, toRaceResponse } from "../races/store.js";
import {
  executeVersionedWrite,
  readIdempotencyKey,
  resolveExpectedVersion,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import {
  applyStartListClose,
  applyStartListPut,
  applyStartListRiderStatus,
  getStartListRow,
  listStartListRows,
  startListAuditSnapshot,
  toStartListResponse,
} from "./store.js";

export type RegisterStartListRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

export async function registerStartListRoutes(
  app: FastifyInstance,
  options: RegisterStartListRoutesOptions,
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

  const sendStartListError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof RaceWriteError || error instanceof CorrectionReasonRequiredError) {
      return sendApiError(reply, error.status, error.code, error.message);
    }
    throw error;
  };

  const requireRaceScope = async (
    request: FastifyRequest,
    reply: FastifyReply,
    raceId: string,
  ): Promise<boolean> => {
    const race = getRaceById(options.getDb(), raceId);
    // Officials get the same 403 for a missing race and another meeting's race
    // (matches requireRaceMeetingScope); System Admin still sees 404.
    if (request.auth?.kind === "official" && (!race || request.auth.meetingId !== race.meetingId)) {
      sendApiError(reply, 403, "forbidden", "You do not have permission to perform this action");
      return false;
    }
    if (!race) {
      sendApiError(reply, 404, "not_found", "Race not found");
      return false;
    }
    return true;
  };

  app.get(
    "/api/v1/races/:raceId/start-list",
    {
      preHandler: [attachAuth, guards.requirePermission("view_races")],
    },
    async (request, reply) => {
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      if (!(await requireRaceScope(request, reply, params.data.raceId))) {
        return;
      }
      try {
        const includeCsaId = canViewCsaId(request.rbac?.roles ?? []);
        const body = toStartListResponse(options.getDb(), params.data.raceId, includeCsaId);
        return reply.send(StartListResponseSchema.parse(body));
      } catch (error) {
        return sendStartListError(reply, error);
      }
    },
  );

  app.put(
    "/api/v1/races/:raceId/start-list",
    {
      preHandler: [attachAuth, guards.attachRoles, guards.requirePermission("manage_start_list")],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      if (!(await requireRaceScope(request, reply, params.data.raceId))) {
        return;
      }

      const parsed = validateRequest(PutStartListInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }

      const rawKey = readIdempotencyKey(request);
      const db = options.getDb();
      const raceId = params.data.raceId;
      const path = `/api/v1/races/${raceId}/start-list`;
      const roles = request.rbac?.roles ?? [];
      const { version: bodyVersion, reason, ...listBody } = parsed.data;
      const expectedVersion = resolveExpectedVersion(request, bodyVersion);

      try {
        let rowsBeforePut = startListAuditSnapshot(listStartListRows(db, raceId));
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PUT",
          path,
          body: request.body ?? {},
          expectedVersion,
          loadCurrent: () => getRaceById(db, raceId) ?? null,
          apply: (current) => {
            rowsBeforePut = startListAuditSnapshot(listStartListRows(db, raceId));
            const saved = applyStartListPut(
              db,
              raceId,
              current.version,
              { ...listBody, version: bodyVersion },
              roles,
              canViewCsaId(roles),
            );
            // After the role check, so an official who may not do this at all hears that first.
            assertCorrectionReason(db, raceId, reason);
            return saved;
          },
          buildAudit: () => ({
            meetingId: getRaceById(db, raceId)!.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "manage_start_list"),
            action: "start_list.put",
            entity: "start_list",
            entityId: raceId,
            before: rowsBeforePut,
            after: startListAuditSnapshot(listStartListRows(db, raceId)),
            reason: reason ?? null,
          }),
          toConflictCurrent: () =>
            toStartListResponse(db, raceId, canViewCsaId(request.rbac?.roles ?? [])),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendStartListError(reply, error);
      }
    },
  );

  const closeOrOpen = (close: boolean) => async (request: FastifyRequest, reply: FastifyReply) => {
    const auth = request.auth!;
    const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
    if (!params.ok) {
      return params.response;
    }
    if (!(await requireRaceScope(request, reply, params.data.raceId))) {
      return;
    }

    const parsed = validateRequest(StartListRaceVersionInputSchema, request.body ?? {}, reply);
    if (!parsed.ok) {
      return parsed.response;
    }

    const rawKey = readIdempotencyKey(request);
    const db = options.getDb();
    const raceId = params.data.raceId;
    const path = `/api/v1/races/${raceId}/start-list/${close ? "close" : "open"}`;
    const roles = request.rbac?.roles ?? [];
    const expectedVersion = resolveExpectedVersion(request, parsed.data.version);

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
        apply: (current) => applyStartListClose(db, raceId, current.version, close, roles),
        shouldWriteAudit: (before, after) =>
          before.version !== after.version || before.startListClosedAt !== after.startListClosedAt,
        buildAudit: (before, after) => ({
          meetingId: before.meetingId,
          raceId,
          actor: auditActorFromOfficialRequest(request, "manage_start_list"),
          action: close ? "start_list.close" : "start_list.open",
          entity: "race",
          entityId: raceId,
          before: { startListClosedAt: before.startListClosedAt },
          after: { startListClosedAt: after.startListClosedAt },
        }),
        toConflictCurrent: (current) => toRaceResponse(current),
      });
      return sendSafeWriteOutcome(reply, outcome);
    } catch (error) {
      return sendStartListError(reply, error);
    }
  };

  app.post(
    "/api/v1/races/:raceId/start-list/close",
    {
      preHandler: [attachAuth, guards.attachRoles, guards.requirePermission("manage_start_list")],
    },
    closeOrOpen(true),
  );

  app.post(
    "/api/v1/races/:raceId/start-list/open",
    {
      preHandler: [attachAuth, guards.attachRoles, guards.requirePermission("manage_start_list")],
    },
    closeOrOpen(false),
  );

  app.patch(
    "/api/v1/races/:raceId/riders/:entryId/status",
    {
      preHandler: [
        attachAuth,
        guards.attachRoles,
        guards.requireAnyPermission(RIDER_STATUS_PERMISSION_ACTIONS),
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceEntryParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      if (!(await requireRaceScope(request, reply, params.data.raceId))) {
        return;
      }

      const parsed = validateRequest(
        UpdateStartListRiderStatusInputSchema,
        request.body ?? {},
        reply,
      );
      if (!parsed.ok) {
        return parsed.response;
      }

      const rawKey = readIdempotencyKey(request);
      const db = options.getDb();
      const { raceId, entryId } = params.data;
      const path = `/api/v1/races/${raceId}/riders/${entryId}/status`;
      const roles = request.rbac?.roles ?? [];
      const { version: bodyVersion, reason, ...statusBody } = parsed.data;

      const rowVersion = resolveExpectedVersion(request, bodyVersion);
      if (rowVersion === undefined) {
        return sendApiError(
          reply,
          400,
          "bad_request",
          "If-Match or version is required for start-list row updates",
        );
      }

      try {
        const outcome = executeVersionedWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "PATCH",
          path,
          body: request.body ?? {},
          expectedVersion: rowVersion,
          loadCurrent: () => getStartListRow(db, raceId, entryId) ?? null,
          apply: (current) => {
            const saved = applyStartListRiderStatus(
              db,
              raceId,
              entryId,
              current.version,
              statusBody,
              roles,
              canViewCsaId(roles),
            );
            assertCorrectionReason(db, raceId, reason);
            return saved;
          },
          buildAudit: (before, after) => {
            const row = after.entries.find((entry) => entry.entryId === entryId);
            const permission =
              (statusBody.status ? permissionForRiderStatus(statusBody.status) : null) ??
              (before.status ? permissionForRiderStatus(before.status) : null) ??
              "manage_start_list";
            return {
              meetingId: getRaceById(db, raceId)!.meetingId,
              raceId,
              entryId,
              actor: auditActorFromOfficialRequest(request, permission),
              action: "start_list.rider_status",
              entity: "start_list_entry",
              entityId: row?.id ?? entryId,
              before: {
                status: before.status,
                statusNote: before.statusNote,
                relToPlace: before.relToPlace,
              },
              after: row
                ? {
                    status: row.status,
                    statusNote: row.statusNote,
                    relToPlace: row.relToPlace,
                  }
                : {},
              reason: reason ?? null,
            };
          },
          toConflictCurrent: () => toStartListResponse(db, raceId, canViewCsaId(roles)),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendStartListError(reply, error);
      }
    },
  );
}
