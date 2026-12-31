import {
  IdempotencyKeySchema,
  MeetingIdParamsSchema,
  PROGRAMME_IMPORT_BODY_LIMIT_BYTES,
  PROGRAMME_IMPORT_SAMPLE_CSV,
  ProgrammeImportBodySchema,
  ProgrammeImportDryRunResponseSchema,
  ProgrammeImportQuerySchema,
  isProgrammeImportDryRun,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getMeetingById } from "../auth/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import { sendApiError, validateRequest } from "../http/index.js";
import type { createRbacGuards } from "../rbac/index.js";
import {
  executeIdempotentWrite,
  readIdempotencyKey,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import {
  assertProgrammeImportable,
  commitProgrammeSheet,
  readProgrammeSheet,
  validateProgrammeSheet,
} from "./import.js";
import type { RegisterRaceRoutesOptions } from "./routes.js";

export async function registerProgrammeImportRoutes(
  app: FastifyInstance,
  options: RegisterRaceRoutesOptions,
  guards: ReturnType<typeof createRbacGuards>,
  attachAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>,
  sendRaceError: (reply: FastifyReply, error: unknown) => FastifyReply,
): Promise<void> {
  app.get(
    "/api/v1/programme/sample.csv",
    {
      preHandler: [attachAuth, guards.requirePermission("build_programme_before_publication")],
    },
    async (_request, reply) =>
      reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", 'attachment; filename="sample-programme.csv"')
        .send(PROGRAMME_IMPORT_SAMPLE_CSV),
  );

  app.post(
    "/api/v1/meetings/:meetingId/programme/import",
    {
      bodyLimit: PROGRAMME_IMPORT_BODY_LIMIT_BYTES,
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
      const query = validateRequest(
        ProgrammeImportQuerySchema,
        request.query ?? {},
        reply,
        "query",
      );
      if (!query.ok) {
        return query.response;
      }
      const body = validateRequest(ProgrammeImportBodySchema, request.body ?? {}, reply);
      if (!body.ok) {
        return body.response;
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const dryRun = isProgrammeImportDryRun(query.data);
      let rawKey: string | undefined;
      if (!dryRun) {
        rawKey = readIdempotencyKey(request);
        if (rawKey === undefined) {
          return sendApiError(
            reply,
            400,
            "idempotency_key_required",
            "Idempotency-Key header is required",
          );
        }
        if (!IdempotencyKeySchema.safeParse(rawKey).success) {
          return sendApiError(
            reply,
            400,
            "bad_request",
            "Idempotency-Key must be 1–128 printable ASCII characters without spaces",
          );
        }
      }

      try {
        assertProgrammeImportable(meeting);
        const sheet = await readProgrammeSheet(body.data.fileName, body.data.fileBase64);

        if (dryRun) {
          const result = validateProgrammeSheet(db, meeting, sheet);
          return ProgrammeImportDryRunResponseSchema.parse({
            dryRun: true,
            valid: result.valid,
            rowCount: result.rowCount,
            errors: result.errors,
            races: result.races,
          });
        }

        const outcome = executeIdempotentWrite({
          db,
          sessionId: auth.sessionId,
          idempotencyKey: rawKey,
          method: "POST",
          path: `/api/v1/meetings/${meeting.id}/programme/import`,
          body: request.body ?? {},
          apply: () => commitProgrammeSheet(db, meeting, sheet),
          buildAudit: (after) => ({
            meetingId: meeting.id,
            actor: auditActorFromOfficialRequest(request, "build_programme_before_publication"),
            action: "programme.import",
            entity: "meeting",
            entityId: meeting.id,
            after: {
              fileName: body.data.fileName,
              importedCount: after.importedCount,
              eventNos: after.eventNos,
            },
          }),
          successStatus: 200,
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        return sendRaceError(reply, error);
      }
    },
  );
}
