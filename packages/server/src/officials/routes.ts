import {
  CreateMeetingOfficialBodySchema,
  GenerateMeetingTokenBodySchema,
  IdempotencyKeySchema,
  IssuedCodesResponseSchema,
  IssuedTokenResponseSchema,
  MintSlotCodesBodySchema,
  MintSlotCodesResponseSchema,
  MeetingIdParamsSchema,
  OfficialsListResponseSchema,
  OfficialIdParamsSchema,
  OfficialResponseSchema,
  RevokeTokenBodySchema,
  RevokeTokenResponseSchema,
  TokenIdParamsSchema,
  UpdateOfficialBodySchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { KeyObject } from "node:crypto";
import { writeAuditEntry } from "../audit/write.js";
import { auditActorFromOfficialRequest } from "../audit/request-actor.js";
import type { IssuedSlotCode, PermissionAction } from "@tcs/shared";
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
  mintSlotCodes,
  type QrTokenRecord,
  reissueQrTokenWithAfterPersist,
  revokeQrTokenWithAfterPersist,
} from "../auth/tokens.js";
import type { SqliteDatabase } from "../db/open.js";
import { MeetingUpdateError, PublishMeetingError } from "../auth/meetings.js";
import {
  HttpClientError,
  mapHttpClientError,
  sendApiError,
  validateRequest,
} from "../http/index.js";
import { applyCredentialNoStore } from "../security-headers.js";
import { createRbacGuards } from "../rbac/index.js";
import { hashWriteRequest } from "../safe-write/hash.js";
import { findIdempotencyRecord, insertIdempotencyRecord } from "../safe-write/idempotency.js";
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
  if (error instanceof MeetingUpdateError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error instanceof PublishMeetingError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  return mapHttpClientError(error);
}

function sendOfficialWriteError(reply: FastifyReply, error: unknown): FastifyReply {
  const mapped = mapOfficialWriteError(error);
  if (mapped) {
    return sendApiError(reply, mapped.status, mapped.code, mapped.message);
  }
  console.error("Unexpected officials write failure", error);
  return sendApiError(reply, 500, "internal_error", "Internal server error");
}

const isPast = (iso: string) => new Date(iso).getTime() <= Date.now();

async function issuedTokenHttpResponse(
  record: QrTokenRecord | Awaited<ReturnType<typeof materializeActiveQrToken>>,
): Promise<IssuedTokenHttpResponse> {
  if (!record) {
    throw new HttpClientError("not_found", 404, "Token not found");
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
      const officials = listMeetingOfficials(db, params.data.meetingId);
      return OfficialsListResponseSchema.parse({ officials });
    },
  );

  app.get(
    "/api/v1/meetings/:meetingId/slot-codes",
    {
      // The reply holds unclaimed login links, so a copied cookie must not be able to read it.
      config: { deviceProof: true },
      preHandler: [
        attachAuth,
        guards.requirePermission("manage_officials_and_qr"),
        guards.requireMeetingScope,
      ],
    },
    async (request, reply) => {
      const publicUrl = options.publicUrl;
      if (!publicUrl) {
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
      // Null for a revoked, expired or already claimed code.
      const loginFor = async (tokenId: string) => {
        const record = await materializeActiveQrToken(db, options.qrPrivateKey, tokenId, publicUrl);
        return record ? issuedTokenHttpResponse(record) : null;
      };

      const codes: IssuedSlotCode[] = [];
      let liveScreen: IssuedTokenHttpResponse | null = null;
      for (const official of listMeetingOfficials(db, meeting.id)) {
        const token = official.token;
        if (!token || token.revokedAt) {
          continue;
        }
        if (official.isLiveScreen) {
          liveScreen = await loginFor(token.tokenId);
          continue;
        }
        // A named person's code works more than once, so it is only shown when it is made.
        if (!token.singleUse) {
          continue;
        }
        const login = await loginFor(token.tokenId);
        codes.push({
          id: token.tokenId,
          officialId: official.id,
          roles: official.roles,
          label: token.label ?? null,
          issuedAt: token.issuedAt,
          expiresAt: token.expiresAt,
          status: login ? "unused" : isPast(token.expiresAt) ? "expired" : "in_use",
          claimedAt: token.claimedAt ?? null,
          lastSeenAt: token.lastSeenAt,
          login: login ? { loginUrl: login.loginUrl, qrSvg: login.qrSvg } : null,
        });
      }

      const shown = codes.filter((code) => code.login !== null).length + (liveScreen ? 1 : 0);
      if (shown > 0) {
        writeAuditEntry(db, {
          meetingId: meeting.id,
          actor: auditActorWithName(request, db, "manage_officials_and_qr"),
          action: "official.codes_view",
          entity: "meeting",
          entityId: meeting.id,
          after: { codesShown: shown },
        });
      }
      applyCredentialNoStore(reply);
      return reply.send(IssuedCodesResponseSchema.parse({ codes, liveScreen }));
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

  app.post(
    "/api/v1/meetings/:meetingId/slot-codes",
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
      const parsed = validateRequest(MintSlotCodesBodySchema, request.body, reply);
      if (!parsed.ok) {
        return parsed.response;
      }
      const rawKey = parseIdempotencyKey(request, reply);
      if (rawKey === null) {
        return reply;
      }
      if (rawKey === undefined) {
        return sendApiError(
          reply,
          400,
          "idempotency_key_required",
          "Idempotency-Key header is required",
        );
      }

      const db = options.getDb();
      const meeting = getMeetingById(db, params.data.meetingId);
      if (!meeting) {
        return sendApiError(reply, 404, "not_found", "Meeting not found");
      }

      const path = `/api/v1/meetings/${params.data.meetingId}/slot-codes`;
      const requestHash = hashWriteRequest("POST", path, request.body ?? {});
      const cached = findIdempotencyRecord(db, auth.sessionId, rawKey);
      if (cached) {
        if (cached.requestHash !== requestHash) {
          return sendApiError(
            reply,
            422,
            "idempotency_key_reuse",
            "Idempotency-Key was already used with a different request",
          );
        }
        // Credentials are not stored at rest: re-sign each still-unclaimed code.
        const stored = JSON.parse(cached.responseBody) as { tokenIds?: string[] };
        const codes = [];
        for (const tokenId of stored.tokenIds ?? []) {
          const record = await materializeActiveQrToken(
            db,
            options.qrPrivateKey,
            tokenId,
            options.publicUrl,
          );
          if (!record) {
            return sendApiError(
              reply,
              409,
              "token_inactive",
              "A code from this request was already used or revoked; use a new Idempotency-Key to mint more",
            );
          }
          codes.push({ ...(await issuedTokenHttpResponse(record)), label: record.label ?? null });
        }
        applyCredentialNoStore(reply);
        return reply
          .status(cached.responseStatus)
          .send(MintSlotCodesResponseSchema.parse({ codes }));
      }

      const actor = auditActorFromOfficialRequest(request, "manage_officials_and_qr");
      try {
        const records = await mintSlotCodes(
          db,
          options.qrPrivateKey,
          {
            meetingId: params.data.meetingId,
            role: parsed.data.role,
            slots: parsed.data.slots,
            ...(parsed.data.labels !== undefined ? { labels: parsed.data.labels } : {}),
            publicUrl: options.publicUrl,
            actor,
          },
          (minted) => {
            insertIdempotencyRecord(db, {
              sessionId: auth.sessionId,
              key: rawKey,
              requestHash,
              responseStatus: 201,
              responseBody: { tokenIds: minted.map((record) => record.id) },
            });
          },
        );
        const codes = [];
        for (const record of records) {
          codes.push({ ...(await issuedTokenHttpResponse(record)), label: record.label ?? null });
        }
        applyCredentialNoStore(reply);
        return reply.status(201).send(MintSlotCodesResponseSchema.parse({ codes }));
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
