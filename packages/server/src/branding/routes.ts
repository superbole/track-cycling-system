import {
  BRANDING_IMAGE_MAX_BYTES,
  BRANDING_IMAGE_TYPES,
  BRANDING_MAX_SPONSORS,
  BrandingImageParamsSchema,
  BrandingParamsSchema,
  BrandingResponseSchema,
  BrandingSponsorParamsSchema,
  SponsorUploadQuerySchema,
  UpdateBrandingInputSchema,
  UpdateSponsorInputSchema,
  checkBrandContrast,
  type BrandingResponse,
} from "@tcs/shared";
import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import {
  executeVersionedWrite,
  readIdempotencyKey,
  resolveExpectedVersion,
  sendSafeWriteOutcome,
} from "../safe-write/index.js";
import { validateImageUpload } from "./image.js";
import {
  addSponsor,
  bumpBranding,
  countSponsors,
  deleteSponsor,
  getBranding,
  readImage,
  saveBranding,
  setLogo,
  updateSponsor,
} from "./store.js";

export type RegisterBrandingRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
};

const WRITE = "manage_meeting_branding" as const;

/** Thrown inside the write so the whole transaction, version included, rolls back. */
class BrandingError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "BrandingError";
  }
}

function requireSponsor(found: boolean): void {
  if (!found) throw new BrandingError("not_found", 404, "Sponsor not found");
}

/**
 * Per-meeting branding (#272, SPEC.md 5.6). Reads are open to every role including the
 * read-only Live Screen; writes need `manage_meeting_branding` and are audited.
 * Images are raw PNG/JPEG/WebP bodies: size-limited, type-sniffed server-side, stored in
 * SQLite under /data and re-served with the sniffed type; the global `nosniff` and CSP headers (SPEC.md 8.1) apply.
 */
export async function registerBrandingRoutes(
  app: FastifyInstance,
  options: RegisterBrandingRoutesOptions,
): Promise<void> {
  await app.register(async (scope) => {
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
    // Raw image bodies only for the allowed types; any other type (including SVG) gets 415.
    scope.addContentTypeParser(
      [...BRANDING_IMAGE_TYPES],
      { parseAs: "buffer", bodyLimit: BRANDING_IMAGE_MAX_BYTES },
      (_request, body, done) => done(null, body),
    );

    const readGuards = [
      attachAuth,
      guards.requirePermission("view_races"),
      guards.requireMeetingScope,
    ];
    const writeGuards = [attachAuth, guards.requirePermission(WRITE), guards.requireMeetingScope];
    const base = "/api/v1/meetings/:meetingId/branding";

    function meetingParams(request: FastifyRequest, reply: FastifyReply) {
      const params = validateRequest(BrandingParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params;
      }
      if (!getMeetingById(options.getDb(), params.data.meetingId)) {
        return {
          ok: false as const,
          response: sendApiError(reply, 404, "not_found", "Meeting not found"),
        };
      }
      return params;
    }

    /**
     * Every branding write: idempotency key, one version for the whole branding, the change, its
     * audit row and the stored reply in one transaction (SPEC.md 6.1).
     */
    const write = (
      request: FastifyRequest,
      reply: FastifyReply,
      meetingId: string,
      spec: {
        action: string;
        /** Body version when the body is JSON; uploads send If-Match only. */
        bodyVersion?: number | undefined;
        status?: number;
        apply: (db: SqliteDatabase, before: BrandingResponse) => unknown;
        audit: (
          before: BrandingResponse,
          after: BrandingResponse,
        ) => {
          entityId: string;
          before: unknown;
          after: unknown;
        };
      },
    ) => {
      const db = options.getDb();
      const body = Buffer.isBuffer(request.body)
        ? { query: request.query, sha256: createHash("sha256").update(request.body).digest("hex") }
        : (request.body ?? {});
      try {
        const outcome = executeVersionedWrite<BrandingResponse, BrandingResponse>({
          db,
          sessionId: request.auth!.sessionId,
          idempotencyKey: readIdempotencyKey(request),
          method: request.method,
          path: request.url,
          body,
          expectedVersion: resolveExpectedVersion(request, spec.bodyVersion),
          loadCurrent: () => getBranding(db, meetingId),
          apply: (before) => {
            if (!bumpBranding(db, meetingId, before.version)) return null;
            spec.apply(db, before);
            return BrandingResponseSchema.parse(getBranding(db, meetingId));
          },
          buildAudit: (before, after) => ({
            meetingId,
            actor: auditActorFromOfficialRequest(request, WRITE),
            action: spec.action,
            entity: "meeting_branding",
            ...spec.audit(before, after),
          }),
          successStatus: spec.status ?? 200,
        });
        return sendSafeWriteOutcome(reply, outcome);
      } catch (error) {
        if (error instanceof BrandingError) {
          return sendApiError(reply, error.status, error.code, error.message);
        }
        throw error;
      }
    };
    const details = (b: BrandingResponse) => ({
      eventName: b.eventName,
      primaryColour: b.primaryColour,
      accentColour: b.accentColour,
    });
    const sponsorOf = (b: BrandingResponse, id: string) => {
      const found = b.sponsors.find((s) => s.id === id);
      return found ? { name: found.name, displayOrder: found.displayOrder } : null;
    };

    scope.get(base, { preHandler: readGuards }, async (request, reply) => {
      const params = meetingParams(request, reply);
      if (!params.ok) {
        return params.response;
      }
      return reply.send(
        BrandingResponseSchema.parse(getBranding(options.getDb(), params.data.meetingId)),
      );
    });

    scope.put(base, { preHandler: writeGuards }, async (request, reply) => {
      const params = meetingParams(request, reply);
      if (!params.ok) {
        return params.response;
      }
      const body = validateRequest(UpdateBrandingInputSchema, request.body ?? {}, reply);
      if (!body.ok) {
        return body.response;
      }
      if (body.data.primaryColour && body.data.accentColour) {
        const contrast = checkBrandContrast(body.data.primaryColour, body.data.accentColour);
        if (!contrast.ok) {
          return sendApiError(reply, 422, contrast.code, contrast.message);
        }
      }
      const { version, ...input } = body.data;
      return write(request, reply, params.data.meetingId, {
        action: "branding.update",
        bodyVersion: version,
        apply: (db) => saveBranding(db, params.data.meetingId, input),
        audit: (before, after) => ({
          entityId: params.data.meetingId,
          before: details(before),
          after: details(after),
        }),
      });
    });

    scope.put(`${base}/logo`, { preHandler: writeGuards }, async (request, reply) => {
      const params = meetingParams(request, reply);
      if (!params.ok) {
        return params.response;
      }
      const check = validateImageUpload(request.body);
      if (!check.ok) {
        return sendApiError(reply, check.status, check.code, check.message);
      }
      const id = params.data.meetingId;
      const data = request.body as Buffer;
      return write(request, reply, id, {
        action: "branding.logo_set",
        apply: (db) => setLogo(db, id, { mime: check.mime, data }),
        audit: (before) => ({
          entityId: id,
          before: { hadLogo: before.logoUrl !== null },
          after: { mime: check.mime, bytes: data.length },
        }),
      });
    });

    scope.delete(`${base}/logo`, { preHandler: writeGuards }, async (request, reply) => {
      const params = meetingParams(request, reply);
      if (!params.ok) {
        return params.response;
      }
      const id = params.data.meetingId;
      return write(request, reply, id, {
        action: "branding.logo_removed",
        apply: (db) => setLogo(db, id, null),
        audit: (before) => ({
          entityId: id,
          before: { hadLogo: before.logoUrl !== null },
          after: { hadLogo: false },
        }),
      });
    });

    scope.post(`${base}/sponsors`, { preHandler: writeGuards }, async (request, reply) => {
      const params = meetingParams(request, reply);
      if (!params.ok) {
        return params.response;
      }
      const query = validateRequest(SponsorUploadQuerySchema, request.query, reply, "query");
      if (!query.ok) {
        return query.response;
      }
      const check = validateImageUpload(request.body);
      if (!check.ok) {
        return sendApiError(reply, check.status, check.code, check.message);
      }
      const id = params.data.meetingId;
      const data = request.body as Buffer;
      let sponsorId = "";
      return write(request, reply, id, {
        action: "branding.sponsor_added",
        status: 201,
        apply: (db) => {
          if (countSponsors(db, id) >= BRANDING_MAX_SPONSORS) {
            throw new BrandingError(
              "too_many_sponsors",
              422,
              `At most ${BRANDING_MAX_SPONSORS} sponsor logos are allowed`,
            );
          }
          sponsorId = addSponsor(db, id, query.data.name, { mime: check.mime, data });
        },
        audit: () => ({
          entityId: sponsorId,
          before: null,
          after: { name: query.data.name, mime: check.mime, bytes: data.length },
        }),
      });
    });

    scope.patch(
      `${base}/sponsors/:sponsorId`,
      { preHandler: writeGuards },
      async (request, reply) => {
        const params = validateRequest(
          BrandingSponsorParamsSchema,
          request.params,
          reply,
          "params",
        );
        if (!params.ok) {
          return params.response;
        }
        const body = validateRequest(UpdateSponsorInputSchema, request.body ?? {}, reply);
        if (!body.ok) {
          return body.response;
        }
        const { meetingId, sponsorId } = params.data;
        const { version, ...patch } = body.data;
        return write(request, reply, meetingId, {
          action: "branding.sponsor_updated",
          bodyVersion: version,
          apply: (db) => requireSponsor(updateSponsor(db, meetingId, sponsorId, patch)),
          audit: (before, after) => ({
            entityId: sponsorId,
            before: sponsorOf(before, sponsorId),
            after: sponsorOf(after, sponsorId),
          }),
        });
      },
    );

    scope.delete(
      `${base}/sponsors/:sponsorId`,
      { preHandler: writeGuards },
      async (request, reply) => {
        const params = validateRequest(
          BrandingSponsorParamsSchema,
          request.params,
          reply,
          "params",
        );
        if (!params.ok) {
          return params.response;
        }
        const { meetingId, sponsorId } = params.data;
        return write(request, reply, meetingId, {
          action: "branding.sponsor_removed",
          apply: (db) => requireSponsor(deleteSponsor(db, meetingId, sponsorId)),
          audit: (before) => ({
            entityId: sponsorId,
            before: sponsorOf(before, sponsorId),
            after: null,
          }),
        });
      },
    );

    scope.get(`${base}/images/:imageId`, { preHandler: readGuards }, async (request, reply) => {
      const params = validateRequest(BrandingImageParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const image = readImage(options.getDb(), params.data.meetingId, params.data.imageId);
      if (!image) {
        return sendApiError(reply, 404, "not_found", "Image not found");
      }
      return reply
        .header("Content-Type", image.mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, no-cache")
        .send(image.data);
    });
  });
}
