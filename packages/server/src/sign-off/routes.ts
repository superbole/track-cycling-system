import {
  RaceIdParamsSchema,
  RaceResponseSchema,
  ReopenInputSchema,
  SignOffInputSchema,
  SignOffResponseSchema,
  canPerform,
  type SignOffResponse,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import { writeAuditEntry } from "../audit/write.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import { createBackup, type BackupStatusTracker, type DataPaths } from "../db/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { RaceWriteError } from "../races/errors.js";
import { getRaceById } from "../races/store.js";
import {
  executeIdempotentWrite,
  readIdempotencyKey,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import { buildRaceResultsResponse } from "../results/store.js";
import { SignOffError, applyReopen, applySignOff } from "./store.js";

export type RegisterSignOffRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
  /** When set, a backup snapshot is taken after every sign-off (SPEC.md 2.4). */
  dataPaths?: DataPaths | undefined;
  /** Told about that snapshot, so a failed USB copy warns the System Admin (#43). */
  backupStatus?: BackupStatusTracker | undefined;
};

export async function registerSignOffRoutes(
  app: FastifyInstance,
  options: RegisterSignOffRoutesOptions,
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
    if (error instanceof SignOffError) {
      return reply.status(error.status).send({
        error: { code: error.code, message: error.message },
        ...error.extra,
      });
    }
    if (error instanceof RaceWriteError) {
      return sendApiError(reply, error.status, error.code, error.message);
    }
    throw error;
  };

  app.post(
    "/api/v1/races/:raceId/sign-off",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("sign_off_results"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      const parsed = validateRequest(SignOffInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) return parsed.response;

      const roles = request.rbac?.roles ?? [];
      if (parsed.data.recordFlagsConfirmed && !canPerform(roles, "sign_off_record_flags")) {
        return sendApiError(reply, 403, "forbidden", "Not permitted to sign off record flags");
      }

      const db = options.getDb();
      const raceId = params.data.raceId;
      const race = getRaceById(db, raceId);
      if (!race) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }

      const actor = auditActorFromOfficialRequest(request, "sign_off_results");
      const name =
        auth.kind === "official"
          ? ((
              db
                .prepare(`SELECT person_name AS n FROM Official WHERE id = ?`)
                .get(auth.officialId) as { n: string | null } | undefined
            )?.n ?? actor.role)
          : actor.role;
      const signer = { role: actor.role, name };

      try {
        const outcome = executeIdempotentWrite<SignOffResponse>({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: readIdempotencyKey(request),
          method: "POST",
          path: `/api/v1/races/${raceId}/sign-off`,
          body: request.body ?? {},
          apply: () => {
            const { response, gaps } = applySignOff(db, raceId, parsed.data, signer, () =>
              buildRaceResultsResponse(db, raceId),
            );
            if (gaps.length > 0) {
              writeAuditEntry(db, {
                meetingId: race.meetingId,
                raceId,
                actor,
                action: "race.sign_off_gaps_confirmed",
                entity: "race",
                entityId: raceId,
                after: { gaps },
              });
            }
            return SignOffResponseSchema.parse(response);
          },
          buildAudit: (after) => ({
            meetingId: race.meetingId,
            raceId,
            actor,
            action: "race.sign_off",
            entity: "race",
            entityId: raceId,
            before: { status: "provisional" },
            after: {
              status: "official",
              resultsVersion: after.resultsVersion,
              recordFlagsConfirmed: after.recordFlagsConfirmed,
              signedOffByName: after.signedOffByName,
            },
          }),
        });

        if (outcome.kind === "success" && options.dataPaths) {
          try {
            const result = await createBackup({ paths: options.dataPaths, db });
            options.backupStatus?.recordBackup(result);
          } catch (backupError) {
            options.backupStatus?.recordFailure(backupError);
            request.log.error({ err: backupError }, "Backup after sign-off failed");
          }
        }
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/races/:raceId/reopen",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("reopen_official_to_corrected"),
        guards.requireRaceMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(RaceIdParamsSchema, request.params, reply, "params");
      if (!params.ok) return params.response;
      const parsed = validateRequest(ReopenInputSchema, request.body ?? {}, reply);
      if (!parsed.ok) return parsed.response;

      const db = options.getDb();
      const raceId = params.data.raceId;
      const race = getRaceById(db, raceId);
      if (!race) {
        return sendApiError(reply, 404, "not_found", "Race not found");
      }

      const resultsVersion = () =>
        (
          db.prepare(`SELECT results_version AS v FROM Race WHERE id = ?`).get(raceId) as {
            v: number;
          }
        ).v;

      try {
        let versionBefore = 0;
        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: readIdempotencyKey(request),
          method: "POST",
          path: `/api/v1/races/${raceId}/reopen`,
          body: request.body ?? {},
          apply: () => {
            versionBefore = resultsVersion();
            return RaceResponseSchema.parse(applyReopen(db, raceId));
          },
          buildAudit: () => ({
            meetingId: race.meetingId,
            raceId,
            actor: auditActorFromOfficialRequest(request, "reopen_official_to_corrected"),
            action: "race.reopen",
            entity: "race",
            entityId: raceId,
            before: { status: "official", resultsVersion: versionBefore },
            after: { status: "corrected", resultsVersion: resultsVersion() },
            reason: parsed.data.reason,
          }),
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );
}
