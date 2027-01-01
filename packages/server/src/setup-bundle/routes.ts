import {
  MeetingIdParamsSchema,
  SetupBundleImportQuerySchema,
  SetupBundleImportResponseSchema,
  SetupBundleSchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ResolveAuth } from "../auth/index.js";
import { writeAuditEntry } from "../audit/index.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import {
  exportSetupBundle,
  importSetupBundle,
  SetupBundleError,
  summariseChanges,
} from "./store.js";

export const SETUP_BUNDLE_IMPORT_BODY_LIMIT_BYTES = 25 * 1024 * 1024;

export type RegisterSetupBundleRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

/** SPEC.md 2.6 / 5.6 "Manual refresh": preview unless the caller explicitly sends dry_run=false. */
export async function registerSetupBundleRoutes(
  app: FastifyInstance,
  options: RegisterSetupBundleRoutesOptions,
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
    "/api/v1/meetings/:meetingId/setup-bundle",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("import_setup_bundle"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      try {
        const actor = auditActorFromOfficialRequest(request, "import_setup_bundle");
        const bundle = exportSetupBundle(db, params.data.meetingId);
        writeAuditEntry(db, {
          meetingId: bundle.meeting.id,
          actor,
          action: "setup_bundle.export",
          entity: "meeting",
          entityId: bundle.meeting.id,
          after: {
            entries: bundle.entries.length,
            races: bundle.races.length,
            startListEntries: bundle.startListEntries.length,
            records: bundle.records.length,
          },
        });
        return reply
          .header("Cache-Control", "no-store")
          .header(
            "Content-Disposition",
            `attachment; filename="setup-bundle-${bundle.meeting.id}.json"`,
          )
          .send(SetupBundleSchema.parse(bundle));
      } catch (error) {
        if (error instanceof SetupBundleError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/v1/setup-bundle/import",
    {
      bodyLimit: SETUP_BUNDLE_IMPORT_BODY_LIMIT_BYTES,
      preHandler: [attachAuth, guards.requirePermission("import_setup_bundle")],
    },
    async (request, reply) => {
      const query = validateRequest(
        SetupBundleImportQuerySchema,
        request.query ?? {},
        reply,
        "query",
      );
      if (!query.ok) {
        return query.response;
      }
      const body = validateRequest(SetupBundleSchema, request.body, reply);
      if (!body.ok) {
        return body.response;
      }
      const bundle = body.data;
      const auth = request.auth!;
      if (auth.kind !== "system_admin" && auth.meetingId !== bundle.meeting.id) {
        return sendApiError(
          reply,
          403,
          "forbidden",
          "You do not have permission to perform this action",
        );
      }

      const apply = query.data.dry_run === "false" || query.data.dry_run === "0";
      const db = options.getDb();
      try {
        const actor = auditActorFromOfficialRequest(request, "import_setup_bundle");
        // Import and its audit row commit together.
        const result = db.transaction(() => {
          const outcome = importSetupBundle(db, bundle, { apply });
          if (apply) {
            writeAuditEntry(db, {
              meetingId: bundle.meeting.id,
              actor,
              action: "setup_bundle.import",
              entity: "meeting",
              entityId: bundle.meeting.id,
              after: { exportedAt: bundle.exportedAt, changes: summariseChanges(outcome.changes) },
            });
          }
          return outcome;
        })();
        return reply.send(SetupBundleImportResponseSchema.parse(result));
      } catch (error) {
        if (error instanceof SetupBundleError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    },
  );
}
