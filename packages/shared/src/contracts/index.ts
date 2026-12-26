/**
 * Shared Zod API contracts (request bodies, query/path params, JSON responses).
 *
 * Convention for every new `/api/v1` route (V0.2 / V0.3 and later):
 * 1. Define request + response schemas here under the matching domain module.
 * 2. Export them from this barrel (and from `@tcs/shared`).
 * 3. Validate bodies/query/params on the server; return ApiErrorResponse on 400.
 * 4. Parse success and error responses on the client with the same schemas.
 * 5. Assert live inject()/fetch responses against the schemas in integration tests.
 *
 * See AGENTS.md "Shared Zod API contracts".
 */

export {
  ApiErrorResponseSchema,
  ApiErrorSchema,
  UuidSchema,
  apiErrorResponse,
  formatZodError,
  type ApiError,
  type ApiErrorResponse,
} from "./common.js";

export { HealthResponseSchema, type HealthResponse } from "./health.js";

export {
  AdminLoginRequestSchema,
  AuthMeResponseSchema,
  DemoSwitchRoleRequestSchema,
  LogoutResponseSchema,
  QrLoginRequestSchema,
  type AdminLoginRequest,
  type AuthMeResponse,
  type DemoSwitchRoleRequest,
  type LogoutResponse,
  type QrLoginRequest,
} from "./auth.js";

export {
  AdminSetupStatusSchema,
  CreateMeetingInputSchema,
  CreateMeetingOfficialBodySchema,
  CreateOfficialInputSchema,
  GenerateMeetingTokenBodySchema,
  IssuedTokenResponseSchema,
  MeetingIdParamsSchema,
  MeetingResponseSchema,
  MeetingsListResponseSchema,
  OfficialResponseSchema,
  type AdminSetupStatus,
  type CreateMeetingInput,
  type CreateMeetingOfficialBody,
  type CreateOfficialInput,
  type GenerateMeetingTokenBody,
  type IssuedTokenResponse,
  type MeetingIdParams,
  type MeetingResponse,
  type MeetingsListResponse,
  type OfficialResponse,
} from "./admin.js";

export {
  AuditEntrySchema,
  AuditListQuerySchema,
  AuditListResponseSchema,
  UtcIsoTimestampSchema,
  type AuditEntry,
  type AuditListQuery,
  type AuditListResponse,
} from "./audit.js";

export {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_KEY_TTL_MS,
  IF_MATCH_HEADER,
  IdempotencyKeySchema,
  MeetingVersionConflictResponseSchema,
  UpdateMeetingInputSchema,
  VersionConflictResponseSchema,
  versionConflictResponse,
  type IdempotencyKey,
  type MeetingVersionConflictResponse,
  type UpdateMeetingInput,
  type VersionConflictResponse,
} from "./safe-write.js";
