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
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import { writeAuditEntry } from "../audit/write.js";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { validateImageUpload } from "./image.js";
import {
  addSponsor,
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

    const audit = (
      request: FastifyRequest,
      meetingId: string,
      action: string,
      entityId: string,
      before: unknown,
      after: unknown,
    ) =>
      writeAuditEntry(options.getDb(), {
        meetingId,
        actor: auditActorFromOfficialRequest(request, WRITE),
        action,
        entity: "meeting_branding",
        entityId,
        before,
        after,
      });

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
      const db = options.getDb();
      const id = params.data.meetingId;
      db.transaction(() => {
        const before = getBranding(db, id);
        saveBranding(db, id, body.data);
        audit(
          request,
          id,
          "branding.update",
          id,
          {
            eventName: before.eventName,
            primaryColour: before.primaryColour,
            accentColour: before.accentColour,
          },
          body.data,
        );
      })();
      return reply.send(getBranding(db, id));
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
      const db = options.getDb();
      const id = params.data.meetingId;
      const data = request.body as Buffer;
      db.transaction(() => {
        const had = getBranding(db, id).logoUrl !== null;
        setLogo(db, id, { mime: check.mime, data });
        audit(
          request,
          id,
          "branding.logo_set",
          id,
          { hadLogo: had },
          { mime: check.mime, bytes: data.length },
        );
      })();
      return reply.send(getBranding(db, id));
    });

    scope.delete(`${base}/logo`, { preHandler: writeGuards }, async (request, reply) => {
      const params = meetingParams(request, reply);
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      const id = params.data.meetingId;
      db.transaction(() => {
        const had = getBranding(db, id).logoUrl !== null;
        setLogo(db, id, null);
        audit(request, id, "branding.logo_removed", id, { hadLogo: had }, { hadLogo: false });
      })();
      return reply.send(getBranding(db, id));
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
      const db = options.getDb();
      const id = params.data.meetingId;
      const data = request.body as Buffer;
      const result = db.transaction(() => {
        if (countSponsors(db, id) >= BRANDING_MAX_SPONSORS) {
          return null;
        }
        const sponsorId = addSponsor(db, id, query.data.name, { mime: check.mime, data });
        audit(request, id, "branding.sponsor_added", sponsorId, null, {
          name: query.data.name,
          mime: check.mime,
          bytes: data.length,
        });
        return sponsorId;
      })();
      if (result === null) {
        return sendApiError(
          reply,
          422,
          "too_many_sponsors",
          `At most ${BRANDING_MAX_SPONSORS} sponsor logos are allowed`,
        );
      }
      return reply.status(201).send(getBranding(db, id));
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
        const db = options.getDb();
        const { meetingId, sponsorId } = params.data;
        const found = db.transaction(() => {
          const ok = updateSponsor(db, meetingId, sponsorId, body.data);
          if (ok) {
            audit(request, meetingId, "branding.sponsor_updated", sponsorId, null, body.data);
          }
          return ok;
        })();
        if (!found) {
          return sendApiError(reply, 404, "not_found", "Sponsor not found");
        }
        return reply.send(getBranding(db, meetingId));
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
        const db = options.getDb();
        const { meetingId, sponsorId } = params.data;
        const found = db.transaction(() => {
          const ok = deleteSponsor(db, meetingId, sponsorId);
          if (ok) {
            audit(request, meetingId, "branding.sponsor_removed", sponsorId, null, null);
          }
          return ok;
        })();
        if (!found) {
          return sendApiError(reply, 404, "not_found", "Sponsor not found");
        }
        return reply.send(getBranding(db, meetingId));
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
