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
  ALLOWED_TRACK_LENGTHS_M,
  CreateMeetingInputSchema,
  CreateMeetingOfficialBodySchema,
  CreateOfficialInputSchema,
  GenerateMeetingTokenBodySchema,
  IssuedTokenResponseSchema,
  MeetingIdParamsSchema,
  MeetingResponseSchema,
  MeetingsListResponseSchema,
  OfficialResponseSchema,
  TrackLengthMSchema,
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
  CANONICAL_CATEGORIES,
  CategoriesListResponseSchema,
  CategoryGenderSchema,
  CategoryIdSchema,
  CategoryResponseSchema,
  isU23CategoryId,
  type CanonicalCategory,
  type CategoriesListResponse,
  type CategoryGender,
  type CategoryId,
  type CategoryResponse,
} from "./categories.js";

export {
  EntriesCsvRowErrorSchema,
  EntriesImportBodySchema,
  EntriesImportCommitResponseSchema,
  EntriesImportDryRunResponseSchema,
  EntriesImportResponseSchema,
  type EntriesCsvRowError,
  type EntriesImportBody,
  type EntriesImportCommitResponse,
  type EntriesImportDryRunResponse,
  type EntriesImportResponse,
} from "./entries-import.js";

export {
  RECORDS_IMPORT_MAX_FILE_BYTES,
  RecordCategoryMappingItemSchema,
  RecordPublicResponseSchema,
  RecordResponseSchema,
  RecordScopeSchema,
  RecordsImportBodySchema,
  RecordsImportCommitResponseSchema,
  RecordsImportDryRunResponseSchema,
  RecordsImportResponseSchema,
  RecordsImportRowErrorSchema,
  RecordsListOfficialResponseSchema,
  RecordsListResponseSchema,
  RecordsLockResponseSchema,
  RecordsMappingPutBodySchema,
  RecordsMappingPutResponseSchema,
  RecordsMappingResponseSchema,
  type RecordCategoryMappingItem,
  type RecordPublicResponse,
  type RecordResponse,
  type RecordScope,
  type RecordsImportBody,
  type RecordsImportCommitResponse,
  type RecordsImportDryRunResponse,
  type RecordsImportResponse,
  type RecordsImportRowError,
  type RecordsListOfficialResponse,
  type RecordsListResponse,
  type RecordsLockResponse,
  type RecordsMappingPutBody,
  type RecordsMappingPutResponse,
  type RecordsMappingResponse,
} from "./records.js";

export {
  CreateEntryInputSchema,
  EntryRiderGenderSchema,
  type EntryRiderGender,
  CsaIdSchema,
  DisciplineSchema,
  EntriesListResponseSchema,
  EntryOfficialResponseSchema,
  EntryPublicResponseSchema,
  EventsSchema,
  isNationalIdLike,
  MeetingEntryParamsSchema,
  MeetingRiderParamsSchema,
  RaceNumberSchema,
  RiderOfficialResponseSchema,
  RiderPublicResponseSchema,
  RidersListResponseSchema,
  UpdateEntryInputSchema,
  UpdateRiderInputSchema,
  type CreateEntryInput,
  type EntriesListResponse,
  type EntryDiscipline,
  type EntryOfficialResponse,
  type EntryPublicResponse,
  type MeetingEntryParams,
  type MeetingRiderParams,
  type RiderOfficialResponse,
  type RiderPublicResponse,
  type RidersListResponse,
  type UpdateEntryInput,
  type UpdateRiderInput,
} from "./entries.js";

export {
  isStartListClosed,
  PutStartListEntryInputSchema,
  PutStartListInputSchema,
  RaceEntryParamsSchema,
  RiderStatusCodeSchema,
  RIDER_STATUS_CODES,
  StartListEntryOfficialSchema,
  StartListEntryPublicSchema,
  StartListRaceVersionInputSchema,
  StartListResponseSchema,
  StartListVersionConflictResponseSchema,
  StartSideSchema,
  UpdateStartListRiderStatusInputSchema,
  type PutStartListInput,
  type RaceEntryParams,
  type RiderStatusCode,
  type StartListEntryOfficial,
  type StartListEntryPublic,
  type StartListResponse,
  type StartSide,
  type UpdateStartListRiderStatusInput,
} from "./start-list.js";

export {
  CreateRaceInputSchema,
  DistanceUnitSchema,
  RACE_STATUSES,
  RACE_STATUS_API_SETTABLE,
  isRacingRollbackToSchedule,
  RaceIdParamsSchema,
  RaceResponseSchema,
  RaceStatusSchema,
  RaceStatusSettableSchema,
  RaceVersionConflictResponseSchema,
  RacesListResponseSchema,
  UpdateRaceInputSchema,
  UpdateRaceStatusInputSchema,
  ShortenRaceInputSchema,
  type CreateRaceInput,
  type RaceDistanceUnit,
  type RaceIdParams,
  type RaceResponse,
  type RaceStatus,
  type RacesListResponse,
  type UpdateRaceInput,
  type UpdateRaceStatusInput,
  type ShortenRaceInput,
} from "./races.js";

export {
  OfficialsListResponseSchema,
  OfficialIdParamsSchema,
  OfficialListItemSchema,
  OfficialTokenSummarySchema,
  PrintableQrSheetItemSchema,
  PrintableQrSheetResponseSchema,
  RevokeTokenBodySchema,
  RevokeTokenResponseSchema,
  TokenIdParamsSchema,
  UpdateOfficialBodySchema,
  type OfficialsListResponse,
  type OfficialIdParams,
  type OfficialListItem,
  type OfficialTokenSummary,
  type PrintableQrSheetItem,
  type PrintableQrSheetResponse,
  type RevokeTokenBody,
  type RevokeTokenResponse,
  type TokenIdParams,
  type UpdateOfficialBody,
} from "./officials.js";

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
