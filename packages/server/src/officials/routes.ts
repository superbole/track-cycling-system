import {
  CreateMeetingOfficialBodySchema,
  GenerateMeetingTokenBodySchema,
  IdempotencyKeySchema,
  IssuedTokenResponseSchema,
  MeetingIdParamsSchema,
  OfficialsListResponseSchema,
  OfficialIdParamsSchema,
  OfficialResponseSchema,
  PrintableQrSheetResponseSchema,
  RevokeTokenBodySchema,
  RevokeTokenResponseSchema,
  TokenIdParamsSchema,
  UpdateOfficialBodySchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { KeyObject } from "node:crypto";
import { writeAuditEntry } from "../audit/write.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { PermissionAction } from "@tcs/shared";
import {
  createOfficialWithRoles,
  getMeetingById,
  patchOfficial,
  type PatchOfficialInput,
  type ResolveAuth,
} from "../auth/index.js";
import { renderQrSvg } from "../auth/qr-svg.js";
import {
  issueQrTokenWithAfterPersist,
  materializeActiveQrToken,
  type QrTokenRecord,
  reissueQrTokenWithAfterPersist,
  revokeQrTokenWithAfterPersist,
} from "../auth/tokens.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { applyCredentialNoStore } from "../security-headers.js";
import { createRbacGuards } from "../rbac/index.js";
import { hashWriteRequest } from "../safe-write/hash.js";
import { insertIdempotencyRecord } from "../safe-write/idempotency.js";
import { readIdempotencyKey } from "../safe-write/index.js";
import {
  type IssuedTokenHttpResponse,
  type IssuedTokenIdempotencyStub,
  replayIdempotentIfPresent,
  replayIdempotentIfPresentAsync,
  issuedTokenStubFromQrRecord,
} from "./idempotent.js";
import { listMeetingOfficials, loadOfficialRow } from "./store.js";

export type RegisterOfficialRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  demoMode?: boolean;
  publicUrl: string | undefined;
  qrPrivateKey: KeyObject;
};

function auditActorWithName(request: FastifyRequest, db: SqliteDatabase, action: PermissionAction) {
  const actor = auditActorFromOfficialRequest(request, action);
  if (request.auth?.kind === "official") {
    const nameRow = db
      .prepare(`SELECT person_name FROM Official WHERE id = ?`)
      .get(request.auth.officialId) as { person_name: string | null } | undefined;
    return {
      role: actor.role,
      tokenId: request.auth.tokenId,
      name: nameRow?.person_name ?? null,
    };
  }
  return {
    role: actor.role,
    tokenId: actor.tokenId ?? null,
    name: null,
  };
}

function parseIdempotencyKey(
  request: FastifyRequest,
  reply: FastifyReply,
): string | undefined | null {
  const rawKey = readIdempotencyKey(request);
  if (rawKey === undefined) {
    return undefined;
  }
  if (!IdempotencyKeySchema.safeParse(rawKey).success) {
    sendApiError(
      reply,
      400,
      "bad_request",
      "Idempotency-Key must be 1–128 printable ASCII characters without spaces",
    );
    return null;
  }
  return rawKey;
}

function mapOfficialWriteError(
  error: unknown,
): { status: number; code: string; message: string } | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }
  switch (error.message) {
    case "Meeting not found":
      return { status: 404, code: "not_found", message: "Meeting not found" };
    case "Official not found":
      return { status: 404, code: "not_found", message: "Official not found" };
    case "At least one role is required":
      return {
        status: 400,
        code: "bad_request",
        message: "At least one role is required",
      };
    case "Official has no roles":
      return {
        status: 400,
        code: "bad_request",
        message: "Official has no assigned roles",
      };
    case "Token not found":
      return { status: 404, code: "not_found", message: "Token not found" };
    case "Token already revoked":
      return {
        status: 409,
        code: "token_already_revoked",
        message: "This token is already revoked",
      };
    case "expiresAt must be after issuedAt":
      return {
        status: 400,
        code: "bad_request",
        message: "Token expiry must be after issue time",
      };
    default:
      return undefined;
  }
}

function sendOfficialWriteError(reply: FastifyReply, error: unknown): FastifyReply {
  const mapped = mapOfficialWriteError(error);
  if (mapped) {
    return sendApiError(reply, mapped.status, mapped.code, mapped.message);
  }
  console.error("Unexpected officials write failure", error);
  return sendApiError(reply, 500, "internal_error", "Internal server error");
}

async function issuedTokenHttpResponse(
  record: QrTokenRecord | Awaited<ReturnType<typeof materializeActiveQrToken>>,
): Promise<IssuedTokenHttpResponse> {
  if (!record) {
    throw new Error("Token not found");
  }
  const qrSvg = await renderQrSvg(record.loginUrl);
  return IssuedTokenResponseSchema.parse({
    id: record.id,
    officialId: record.officialId,
    meetingId: record.meetingId,
    issuedAt: record.issuedAt,
    expiresAt: record.expiresAt,
    loginUrl: record.loginUrl,
    roles: record.roles,
    name: record.name,
    qrSvg,
  });
}

async function rehydrateIssuedTokenStub(
  db: SqliteDatabase,
  stub: IssuedTokenIdempotencyStub,
  privateKey: KeyObject,
  publicUrl: string,
): Promise<IssuedTokenHttpResponse | null> {
  const record = await materializeActiveQrToken(db, privateKey, stub.id, publicUrl);
  if (!record) {
    return null;
  }
  return issuedTokenHttpResponse(record);
}

export async function registerOfficialRoutes(
  app: FastifyInstance,
  options: RegisterOfficialRoutesOptions,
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
    "/api/v1/meetings/:meetingId/officials",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("manage_officials_and_qr"),
        guards.requireMeetingScope,
      ],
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
      const actor = auditActorFromOfficialRequest(request, "manage_officials_and_qr");
      const officials = listMeetingOfficials(db, params.data.meetingId, {
        ensureLiveScreen: true,
        actor,
      });
      return OfficialsListResponseSchema.parse({ officials });
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/officials/printable-qr-sheet",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("manage_officials_and_qr"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      if (!options.publicUrl) {
        return sendApiError(
          reply,
          503,
          "public_url_required",
          "TCS_PUBLIC_URL must be set to build QR login links",
        );
      }
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }
      const actor = auditActorFromOfficialRequest(request, "manage_officials_and_qr");
      const officials = listMeetingOfficials(db, params.data.meetingId, {
        ensureLiveScreen: true,
        actor,
      });
      const items = await Promise.all(
        officials.map(async (official) => {
          let token = null;
          const activeId = official.token?.revokedAt ? null : official.token?.tokenId;
          if (activeId) {
            const materialized = await materializeActiveQrToken(
              db,
              options.qrPrivateKey,
              activeId,
              options.publicUrl!,
            );
            if (materialized) {
              token = await issuedTokenHttpResponse(materialized);
            }
          }
          return {
            officialId: official.id,
            personName: official.personName,
            roles: official.roles,
            isLiveScreen: official.isLiveScreen,
            token,
          };
        }),
      );
      const body = PrintableQrSheetResponseSchema.parse({
        meetingId: meeting.id,
        meetingName: meeting.name,
        items,
      });
      const tokensShown = items.filter((item) => item.token !== null).length;
      if (tokensShown > 0) {
        writeAuditEntry(db, {
          meetingId: meeting.id,
          actor: auditActorWithName(request, db, "manage_officials_and_qr"),
          action: "official.qr_sheet_view",
          entity: "meeting",
          entityId: meeting.id,
          after: { tokensShown },
        });
      }
      applyCredentialNoStore(reply);
      return reply.send(body);
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/officials",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("manage_officials_and_qr"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(CreateMeetingOfficialBodySchema, request.body, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const path = `/api/v1/meetings/${params.data.meetingId}/officials`;
      if (
        replayIdempotentIfPresent(
          db,
          auth.sessionId,
          rawKey,
          "POST",
          path,
          request.body ?? {},
          reply,
        )
      ) {
        return;
      }

      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const actor = auditActorFromOfficialRequest(request, "manage_officials_and_qr");

      try {
        const stored = db.transaction(() => {
          const official = createOfficialWithRoles(
            db,
            {
              meetingId: params.data.meetingId,
              roles: parsed.data.roles,
              ...(parsed.data.personName !== undefined
                ? { personName: parsed.data.personName }
                : {}),
            },
            { actor, audit: true },
          );
          const body = OfficialResponseSchema.parse({
            id: official.id,
            meetingId: official.meetingId,
            personName: official.personName,
            roles: official.roles,
          });
          insertIdempotencyRecord(db, {
            sessionId: auth.sessionId,
            key: rawKey,
            requestHash: hashWriteRequest("POST", path, request.body ?? {}),
            responseStatus: 201,
            responseBody: body,
          });
          return body;
        })();
        return reply.status(201).send(stored);
      } catch (error) {
        return sendOfficialWriteError(reply, error);
      }
    },
  );

  app.patch(
    "/api/v1/meetings/:meetingId/officials/:officialId",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("manage_officials_and_qr"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const paramsResult = validateRequest(OfficialIdParamsSchema, request.params, reply, "params");
      if (!paramsResult.ok) {
        return paramsResult.response;
      }
      const { meetingId, officialId } = paramsResult.data;
      const parsed = validateRequest(UpdateOfficialBodySchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const db = options.getDb();
      const existing = loadOfficialRow(db, officialId);
      if (!existing || existing.meetingId !== meetingId) {
        return sendApiError(reply, 404, "not_found", "Official not found in this meeting");
      }

      const path = `/api/v1/meetings/${meetingId}/officials/${officialId}`;
      if (
        replayIdempotentIfPresent(
          db,
          auth.sessionId,
          rawKey,
          "PATCH",
          path,
          request.body ?? {},
          reply,
        )
      ) {
        return;
      }

      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      try {
        const actor = auditActorFromOfficialRequest(request, "manage_officials_and_qr");
        const patchInput: PatchOfficialInput = {};
        if (parsed.data.personName !== undefined) {
          patchInput.personName = parsed.data.personName;
        }
        if (parsed.data.roles !== undefined) {
          patchInput.roles = parsed.data.roles;
        }
        const body = db.transaction(() => {
          const { official } = patchOfficial(db, officialId, patchInput, {
            actor,
            audit: true,
          });
          const response = OfficialResponseSchema.parse({
            id: official.id,
            meetingId: official.meetingId,
            personName: official.personName,
            roles: [...official.roles],
          });
          insertIdempotencyRecord(db, {
            sessionId: auth.sessionId,
            key: rawKey,
            requestHash: hashWriteRequest("PATCH", path, request.body ?? {}),
            responseStatus: 200,
            responseBody: response,
          });
          return response;
        })();
        return reply.send(body);
      } catch (error) {
        return sendOfficialWriteError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/meetings/:meetingId/tokens/generate",
    {
      preHandler: [
        attachAuth,
        guards.requirePermission("manage_officials_and_qr"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      if (!options.publicUrl) {
        return sendApiError(
          reply,
          503,
          "public_url_required",
          "TCS_PUBLIC_URL must be set to generate QR login links",
        );
      }

      const auth = request.auth!;
      const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(GenerateMeetingTokenBodySchema, request.body, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const db = options.getDb();
      const official = loadOfficialRow(db, parsed.data.officialId);
      if (!official || official.meetingId !== params.data.meetingId) {
        return sendApiError(reply, 404, "not_found", "Official not found in this meeting");
      }

      const path = `/api/v1/meetings/${params.data.meetingId}/tokens/generate`;
      if (
        await replayIdempotentIfPresentAsync(
          db,
          auth.sessionId,
          rawKey,
          "POST",
          path,
          request.body ?? {},
          reply,
          {
            rehydrateIssuedToken: (stub) =>
              rehydrateIssuedTokenStub(db, stub, options.qrPrivateKey, options.publicUrl!),
          },
        )
      ) {
        return;
      }

      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const actor = auditActorFromOfficialRequest(request, "manage_officials_and_qr");

      try {
        const requestHash = hashWriteRequest("POST", path, request.body ?? {});
        const token = await issueQrTokenWithAfterPersist(
          db,
          options.qrPrivateKey,
          {
            officialId: official.id,
            publicUrl: options.publicUrl,
            actor,
          },
          (record) => {
            insertIdempotencyRecord(db, {
              sessionId: auth.sessionId,
              key: rawKey,
              requestHash,
              responseStatus: 201,
              responseBody: issuedTokenStubFromQrRecord(record),
            });
          },
        );
        const body = await issuedTokenHttpResponse(token);
        applyCredentialNoStore(reply);
        return reply.status(201).send(body);
      } catch (error) {
        return sendOfficialWriteError(reply, error);
      }
    },
  );

  app.post(
    "/api/v1/tokens/:tokenId/revoke",
    {
      preHandler: [attachAuth, guards.requirePermission("invalidate_qr_token")],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const params = validateRequest(TokenIdParamsSchema, request.params, reply, "params");
      if (!params.ok) {
        return params.response;
      }
      const parsed = validateRequest(RevokeTokenBodySchema, request.body ?? {}, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      if (!options.publicUrl && parsed.data.reissue === true) {
        return sendApiError(
          reply,
          503,
          "public_url_required",
          "TCS_PUBLIC_URL must be set to re-issue QR login links",
        );
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }

      const db = options.getDb();
      const tokenRow = db
        .prepare(`SELECT id, official_id, meeting_id, revoked_at FROM QrToken WHERE id = ?`)
        .get(params.data.tokenId) as
        | { id: string; official_id: string; meeting_id: string; revoked_at: string | null }
        | undefined;
      if (!tokenRow) {
        return sendApiError(reply, 404, "not_found", "Token not found");
      }

      if (auth.kind === "official" && auth.meetingId !== tokenRow.meeting_id) {
        return sendApiError(
          reply,
          403,
          "forbidden",
          "You do not have permission to perform this action",
        );
      }

      const path = `/api/v1/tokens/${params.data.tokenId}/revoke`;
      if (
        await replayIdempotentIfPresentAsync(
          db,
          auth.sessionId,
          rawKey,
          "POST",
          path,
          request.body ?? {},
          reply,
          {
            rehydrateRevoke: async (stored) => {
              if (typeof stored !== "object" || stored === null || !("reissued" in stored)) {
                return stored;
              }
              const row = stored as {
                tokenId: string;
                revokedAt: string;
                reissued: IssuedTokenIdempotencyStub | null;
              };
              if (!row.reissued) {
                return row;
              }
              const reissued = await rehydrateIssuedTokenStub(
                db,
                row.reissued,
                options.qrPrivateKey,
                options.publicUrl!,
              );
              if (!reissued) {
                return null;
              }
              return RevokeTokenResponseSchema.parse({
                tokenId: row.tokenId,
                revokedAt: row.revokedAt,
                reissued,
              });
            },
          },
        )
      ) {
        return;
      }

      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const actor = auditActorFromOfficialRequest(request, "invalidate_qr_token");
      const reissue = parsed.data.reissue === true;

      try {
        const requestHash = hashWriteRequest("POST", path, request.body ?? {});
        let body: ReturnType<typeof RevokeTokenResponseSchema.parse>;
        if (reissue) {
          const { issued, revokedAt } = await reissueQrTokenWithAfterPersist(
            db,
            options.qrPrivateKey!,
            {
              officialId: tokenRow.official_id,
              publicUrl: options.publicUrl!,
              actor,
              reason: parsed.data.reason ?? "reissue",
              revokeTokenId: params.data.tokenId,
            },
            (result) => {
              insertIdempotencyRecord(db, {
                sessionId: auth.sessionId,
                key: rawKey,
                requestHash,
                responseStatus: 200,
                responseBody: {
                  tokenId: params.data.tokenId,
                  revokedAt: result.revokedAt,
                  reissued: issuedTokenStubFromQrRecord(result.issued),
                },
              });
            },
          );
          const reissued = await issuedTokenHttpResponse(issued);
          body = RevokeTokenResponseSchema.parse({
            tokenId: params.data.tokenId,
            revokedAt,
            reissued,
          });
        } else {
          const row = revokeQrTokenWithAfterPersist(
            db,
            {
              tokenId: params.data.tokenId,
              actor,
              reason: parsed.data.reason ?? null,
            },
            () => {
              const revoked = db
                .prepare(`SELECT id, revoked_at FROM QrToken WHERE id = ?`)
                .get(params.data.tokenId) as { id: string; revoked_at: string | null };
              insertIdempotencyRecord(db, {
                sessionId: auth.sessionId,
                key: rawKey,
                requestHash,
                responseStatus: 200,
                responseBody: {
                  tokenId: revoked.id,
                  revokedAt: revoked.revoked_at!,
                  reissued: null,
                },
              });
            },
          );
          body = RevokeTokenResponseSchema.parse({
            tokenId: row.id,
            revokedAt: row.revoked_at!,
            reissued: null,
          });
        }
        if (body.reissued) {
          applyCredentialNoStore(reply);
        }
        return reply.send(body);
      } catch (error) {
        return sendOfficialWriteError(reply, error);
      }
    },
  );
}
