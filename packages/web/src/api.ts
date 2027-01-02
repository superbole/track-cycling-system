import {
  AdminSetupStatusSchema,
  BrandingResponseSchema,
  UpdateBrandingInputSchema,
  UpdateSponsorInputSchema,
  ApiErrorResponseSchema,
  AuthMeResponseSchema,
  BackupStatusResponseSchema,
  CategoriesListResponseSchema,
  CreateEntryInputSchema,
  CreateRaceInputSchema,
  CreateRacesBatchInputSchema,
  CreateRacesBatchResponseSchema,
  EntriesImportDryRunResponseSchema,
  ProgrammeImportDryRunResponseSchema,
  ProgrammeImportResponseSchema,
  EntriesImportResponseSchema,
  EntriesListResponseSchema,
  EntryOfficialResponseSchema,
  HealthResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  IssuedTokenResponseSchema,
  LiveDisplayResponseSchema,
  OfficialsListResponseSchema,
  MeetingResponseSchema,
  OfficialResponseSchema,
  IssuedCodesResponseSchema,
  RevokeTokenBodySchema,
  RevokeTokenResponseSchema,
  RaceResponseSchema,
  RacesListResponseSchema,
  UpdateEntryInputSchema,
  UpdateRaceInputSchema,
  ReorderRacesInputSchema,
  ShortenRaceInputSchema,
  UpdateMeetingInputSchema,
  UpdateRaceStatusInputSchema,
  PutStartListInputSchema,
  RaceResultsResponseSchema,
  ReopenInputSchema,
  SignOffGapsResponseSchema,
  SignOffInputSchema,
  SignOffResponseSchema,
  SignOffVersionConflictResponseSchema,
  FinishOrderResponseSchema,
  FinishOrderVersionConflictResponseSchema,
  PutFinishOrderInputSchema,
  PutWinnerTimeInputSchema,
  PointsRaceEntryResponseSchema,
  SprintWriteResponseSchema,
  LapEventWriteResponseSchema,
  FinalLapOrderWriteResponseSchema,
  StartListResponseSchema,
  StartListVersionConflictResponseSchema,
  UpdateStartListRiderStatusInputSchema,
  VersionConflictResponseSchema,
  type AdminSetupStatus,
  type BrandingResponse,
  type UpdateBrandingInput,
  type UpdateSponsorInput,
  type ApiError as SharedApiError,
  type AuthMeResponse,
  type DevicePublicKey,
  type BackupStatusResponse,
  type CategoriesListResponse,
  type CreateEntryInput,
  type CreateRaceInput,
  type CreateRacesBatchInput,
  type CreateRacesBatchResponse,
  type CreateMeetingInput,
  type CreateMeetingOfficialBody,
  type EntriesImportDryRunResponse,
  type ProgrammeImportDryRunResponse,
  type ProgrammeImportResponse,
  type EntriesImportResponse,
  type EntriesListResponse,
  type EntryOfficialResponse,
  type HealthResponse,
  type IssuedTokenResponse,
  type LiveDisplayResponse,
  type OfficialsListResponse,
  type MeetingResponse,
  type OfficialResponse,
  type IssuedCodesResponse,
  type RevokeTokenBody,
  type RevokeTokenResponse,
  type UpdateOfficialBody,
  type OfficialRole,
  type RacesListResponse,
  type RaceResponse,
  type UpdateEntryInput,
  type UpdateMeetingInput,
  type UpdateRaceInput,
  type ShortenRaceInput,
  type UpdateRaceStatusInput,
  type PutStartListInput,
  type RaceResultsResponse,
  type ReopenInput,
  type SignOffGap,
  type SignOffInput,
  type SignOffResponse,
  type FinishOrderResponse,
  type PutFinishOrderInput,
  type PutWinnerTimeInput,
  type PointsRaceEntryResponse,
  type PutSprintInput,
  type SprintWriteResponse,
  type CreateLapEventInput,
  type LapEventWriteResponse,
  type FinalLapOrderWriteResponse,
  type StartListResponse,
  type UpdateStartListRiderStatusInput,
  SYSTEM_ADMIN_ROLE,
  MintSlotCodesResponseSchema,
  type MintSlotCodesBody,
  type MintSlotCodesResponse,
  WipeRequestSchema,
  WipeResponseSchema,
  type WipeRequest,
  type WipeResponse,
  MeetingsListResponseSchema,
  AuditListResponseSchema,
  type AuditListResponse,
} from "@tcs/shared";
import { deviceFetch } from "./deviceFetch";
import { clearAllDrafts } from "./lib/drafts";

/** Client-facing API failure: HTTP status plus the shared error envelope fields. */
export type ApiError = SharedApiError & {
  status: number;
};

export type EntryVersionConflictError = ApiError & {
  code: "version_conflict";
  current: EntryOfficialResponse;
};

export type RaceVersionConflictError = ApiError & {
  code: "version_conflict";
  current: RaceResponse;
};

export type StartListVersionConflictError = ApiError & {
  code: "version_conflict";
  current: StartListResponse;
};

async function parseError(response: Response): Promise<ApiError> {
  try {
    const body = ApiErrorResponseSchema.parse(await response.json());
    return {
      status: response.status,
      code: body.error.code,
      message: body.error.message,
    };
  } catch {
    return {
      status: response.status,
      code: "request_failed",
      message: `Request failed (${response.status})`,
    };
  }
}

function encodeId(segment: string): string {
  return encodeURIComponent(segment);
}

async function requestJson<T>(
  path: string,
  init: RequestInit | undefined,
  parse: (data: unknown) => T,
): Promise<T> {
  const response = await deviceFetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  if (response.status === 204) {
    return parse(undefined);
  }
  return parse(await response.json());
}

async function parseEntryVersionConflict(response: Response): Promise<EntryVersionConflictError> {
  const raw: unknown = await response.json();
  const conflict = VersionConflictResponseSchema.safeParse(raw);
  if (!conflict.success) {
    throw await parseError(
      new Response(JSON.stringify(raw), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  const current = EntryOfficialResponseSchema.parse(conflict.data.current);
  return {
    status: 409,
    code: "version_conflict",
    message: conflict.data.error.message,
    current,
  };
}

async function writeEntryJson(
  path: string,
  init: RequestInit & { headers: Record<string, string> },
  parse: (data: unknown) => EntryOfficialResponse,
): Promise<EntryOfficialResponse> {
  const response = await deviceFetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (response.status === 409) {
    throw await parseEntryVersionConflict(response);
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  return parse(await response.json());
}

export function isEntryVersionConflict(error: unknown): error is EntryVersionConflictError {
  return (
    isApiError(error) &&
    error.status === 409 &&
    error.code === "version_conflict" &&
    "current" in error &&
    typeof (error as EntryVersionConflictError).current === "object"
  );
}

async function writeRaceJson<T>(
  path: string,
  init: RequestInit & { headers: Record<string, string> },
  parse: (data: unknown) => T,
): Promise<T> {
  const response = await deviceFetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (response.status === 409) {
    const raw: unknown = await response.json();
    const conflict = VersionConflictResponseSchema.safeParse(raw);
    if (conflict.success) {
      const current = RaceResponseSchema.parse(conflict.data.current);
      throw {
        status: 409,
        code: "version_conflict",
        message: conflict.data.error.message,
        current,
      } satisfies RaceVersionConflictError;
    }
    throw await parseError(
      new Response(JSON.stringify(raw), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  return parse(await response.json());
}

export function isRaceVersionConflict(error: unknown): error is RaceVersionConflictError {
  return (
    isApiError(error) &&
    error.status === 409 &&
    error.code === "version_conflict" &&
    "current" in error &&
    RaceResponseSchema.safeParse((error as RaceVersionConflictError).current).success
  );
}

export function isApiError(error: unknown): error is ApiError {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error &&
    typeof (error as ApiError).status === "number" &&
    typeof (error as ApiError).code === "string" &&
    typeof (error as ApiError).message === "string"
  );
}

export async function fetchHealth(): Promise<HealthResponse> {
  return requestJson("/api/v1/health", { method: "GET" }, (data) =>
    HealthResponseSchema.parse(data),
  );
}

export async function fetchAuthMe(): Promise<AuthMeResponse> {
  return requestJson("/api/v1/auth/me", { method: "GET" }, (data) =>
    AuthMeResponseSchema.parse(data),
  );
}

export async function qrLogin(
  token: string,
  devicePublicKey?: DevicePublicKey | null,
): Promise<AuthMeResponse> {
  return requestJson(
    "/api/v1/auth/qr",
    {
      method: "POST",
      body: JSON.stringify(devicePublicKey ? { token, devicePublicKey } : { token }),
    },
    (data) => AuthMeResponseSchema.parse(data),
  );
}

export async function fetchMeeting(meetingId: string): Promise<MeetingResponse> {
  return requestJson(`/api/v1/meetings/${encodeId(meetingId)}`, { method: "GET" }, (data) =>
    MeetingResponseSchema.parse(data),
  );
}

export async function fetchMeetingCategories(meetingId: string): Promise<CategoriesListResponse> {
  return requestJson(
    `/api/v1/meetings/${encodeId(meetingId)}/categories`,
    { method: "GET" },
    (data) => CategoriesListResponseSchema.parse(data),
  );
}

export async function fetchEntries(meetingId: string): Promise<EntriesListResponse> {
  return requestJson(`/api/v1/meetings/${encodeId(meetingId)}/entries`, { method: "GET" }, (data) =>
    EntriesListResponseSchema.parse(data),
  );
}

export async function createEntry(
  meetingId: string,
  input: CreateEntryInput,
  idempotencyKey: string,
): Promise<EntryOfficialResponse> {
  const body = CreateEntryInputSchema.parse(input);
  return writeEntryJson(
    `/api/v1/meetings/${encodeId(meetingId)}/entries`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => EntryOfficialResponseSchema.parse(data),
  );
}

export async function updateEntry(
  meetingId: string,
  entryId: string,
  input: UpdateEntryInput,
  idempotencyKey: string,
  expectedVersion: number,
): Promise<EntryOfficialResponse> {
  const body = UpdateEntryInputSchema.parse({ ...input, version: expectedVersion });
  return writeEntryJson(
    `/api/v1/meetings/${encodeId(meetingId)}/entries/${encodeId(entryId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(expectedVersion),
      },
    },
    (data) => EntryOfficialResponseSchema.parse(data),
  );
}

export async function downloadSampleEntriesCsv(): Promise<Blob> {
  const response = await fetch("/api/v1/entries/sample.csv", {
    method: "GET",
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  return response.blob();
}

export async function dryRunEntriesImport(
  meetingId: string,
  csv: string,
): Promise<EntriesImportDryRunResponse> {
  return requestJson(
    `/api/v1/meetings/${encodeId(meetingId)}/entries/import?dry_run=true`,
    { method: "POST", body: JSON.stringify({ csv }) },
    (data) => EntriesImportDryRunResponseSchema.parse(data),
  );
}

export async function commitEntriesImport(
  meetingId: string,
  csv: string,
  idempotencyKey: string,
): Promise<EntriesImportResponse> {
  return requestJson(
    `/api/v1/meetings/${encodeId(meetingId)}/entries/import`,
    {
      method: "POST",
      body: JSON.stringify({ csv }),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => EntriesImportResponseSchema.parse(data),
  );
}

export async function downloadSampleProgrammeCsv(): Promise<Blob> {
  const response = await fetch("/api/v1/programme/sample.csv", {
    method: "GET",
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw await parseError(response);
  }
  return response.blob();
}

export async function dryRunProgrammeImport(
  meetingId: string,
  fileName: string,
  fileBase64: string,
): Promise<ProgrammeImportDryRunResponse> {
  return requestJson(
    `/api/v1/meetings/${encodeId(meetingId)}/programme/import?dry_run=true`,
    { method: "POST", body: JSON.stringify({ fileName, fileBase64 }) },
    (data) => ProgrammeImportDryRunResponseSchema.parse(data),
  );
}

export async function commitProgrammeImport(
  meetingId: string,
  fileName: string,
  fileBase64: string,
  idempotencyKey: string,
): Promise<ProgrammeImportResponse> {
  return requestJson(
    `/api/v1/meetings/${encodeId(meetingId)}/programme/import`,
    {
      method: "POST",
      body: JSON.stringify({ fileName, fileBase64 }),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => ProgrammeImportResponseSchema.parse(data),
  );
}

export async function adminLogin(password: string): Promise<AuthMeResponse> {
  return requestJson(
    "/api/v1/admin/login",
    { method: "POST", body: JSON.stringify({ password }) },
    (data) => AuthMeResponseSchema.parse(data),
  );
}

export async function logout(): Promise<void> {
  // Drafts are deleted on logout (SPEC.md 6.4), even if the request fails.
  clearAllDrafts();
  await requestJson("/api/v1/auth/logout", { method: "POST" }, () => undefined);
}

export async function switchDemoRole(
  role: OfficialRole | typeof SYSTEM_ADMIN_ROLE,
): Promise<AuthMeResponse> {
  return requestJson(
    "/api/v1/admin/demo/switch-role",
    { method: "POST", body: JSON.stringify({ role }) },
    (data) => AuthMeResponseSchema.parse(data),
  );
}

export async function fetchSetupStatus(): Promise<AdminSetupStatus> {
  return requestJson("/api/v1/admin/setup/status", { method: "GET" }, (data) =>
    AdminSetupStatusSchema.parse(data),
  );
}

export async function createMeeting(input: CreateMeetingInput): Promise<MeetingResponse> {
  return requestJson("/api/v1/meetings", { method: "POST", body: JSON.stringify(input) }, (data) =>
    MeetingResponseSchema.parse(data),
  );
}

export async function fetchOfficials(meetingId: string): Promise<OfficialsListResponse> {
  return requestJson(`/api/v1/meetings/${meetingId}/officials`, { method: "GET" }, (data) =>
    OfficialsListResponseSchema.parse(data),
  );
}

/** Shows the login links of unused codes, so each call is written to the audit log. */
export async function fetchIssuedCodes(meetingId: string): Promise<IssuedCodesResponse> {
  return requestJson(`/api/v1/meetings/${meetingId}/slot-codes`, { method: "GET" }, (data) =>
    IssuedCodesResponseSchema.parse(data),
  );
}

export async function createOfficial(
  meetingId: string,
  body: CreateMeetingOfficialBody,
  idempotencyKey: string,
): Promise<OfficialResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/officials`,
    {
      method: "POST",
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify(body),
    },
    (data) => OfficialResponseSchema.parse(data),
  );
}

export async function updateOfficial(
  meetingId: string,
  officialId: string,
  body: UpdateOfficialBody,
  idempotencyKey: string,
): Promise<OfficialResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/officials/${officialId}`,
    {
      method: "PATCH",
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify(body),
    },
    (data) => OfficialResponseSchema.parse(data),
  );
}

export async function generateOfficialToken(
  meetingId: string,
  officialId: string,
  idempotencyKey: string,
): Promise<IssuedTokenResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/tokens/generate`,
    {
      method: "POST",
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify({ officialId }),
    },
    (data) => IssuedTokenResponseSchema.parse(data),
  );
}

export async function mintSlotCodes(
  meetingId: string,
  body: MintSlotCodesBody,
  idempotencyKey: string,
): Promise<MintSlotCodesResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/slot-codes`,
    {
      method: "POST",
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify(body),
    },
    (data) => MintSlotCodesResponseSchema.parse(data),
  );
}

export async function revokeOfficialToken(
  tokenId: string,
  body: RevokeTokenBody,
  idempotencyKey: string,
): Promise<RevokeTokenResponse> {
  return requestJson(
    `/api/v1/tokens/${tokenId}/revoke`,
    {
      method: "POST",
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify(RevokeTokenBodySchema.parse(body)),
    },
    (data) => RevokeTokenResponseSchema.parse(data),
  );
}

export async function fetchRaces(meetingId: string) {
  return requestJson(`/api/v1/meetings/${meetingId}/races`, { method: "GET" }, (data) =>
    RacesListResponseSchema.parse(data),
  );
}

export async function fetchRace(raceId: string): Promise<RaceResponse> {
  return requestJson(`/api/v1/races/${raceId}`, { method: "GET" }, (data) =>
    RaceResponseSchema.parse(data),
  );
}

export async function fetchRaceResults(raceId: string): Promise<RaceResultsResponse> {
  return requestJson(`/api/v1/races/${raceId}/results`, { method: "GET" }, (data) =>
    RaceResultsResponseSchema.parse(data),
  );
}

export async function fetchLiveDisplay(
  meetingId: string,
  eventNo?: number,
): Promise<LiveDisplayResponse> {
  const query = eventNo === undefined ? "" : `?eventNo=${eventNo}`;
  return requestJson(
    `/api/v1/live/${encodeURIComponent(meetingId)}/display${query}`,
    { method: "GET" },
    (data) => LiveDisplayResponseSchema.parse(data),
  );
}

export async function fetchStartList(raceId: string): Promise<StartListResponse> {
  return requestJson(`/api/v1/races/${raceId}/start-list`, { method: "GET" }, (data) =>
    StartListResponseSchema.parse(data),
  );
}

async function writeStartListJson<T>(
  path: string,
  init: RequestInit & { headers: Record<string, string> },
  parse: (data: unknown) => T,
): Promise<T> {
  const response = await deviceFetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (response.status === 409) {
    const raw: unknown = await response.json();
    const startConflict = StartListVersionConflictResponseSchema.safeParse(raw);
    if (startConflict.success) {
      throw {
        status: 409,
        code: "version_conflict",
        message: startConflict.data.error.message,
        current: startConflict.data.current,
      } satisfies StartListVersionConflictError;
    }
    const raceConflict = VersionConflictResponseSchema.safeParse(raw);
    if (raceConflict.success) {
      const current = RaceResponseSchema.parse(raceConflict.data.current);
      throw {
        status: 409,
        code: "version_conflict",
        message: raceConflict.data.error.message,
        current,
      } satisfies RaceVersionConflictError;
    }
    throw await parseError(
      new Response(JSON.stringify(raw), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  return parse(await response.json());
}

export function isStartListVersionConflict(error: unknown): error is StartListVersionConflictError {
  return (
    isApiError(error) &&
    error.status === 409 &&
    error.code === "version_conflict" &&
    "current" in error &&
    StartListResponseSchema.safeParse((error as StartListVersionConflictError).current).success
  );
}

export async function putStartList(
  raceId: string,
  input: PutStartListInput,
  idempotencyKey: string,
  raceVersion: number,
): Promise<StartListResponse> {
  const body = PutStartListInputSchema.parse({ ...input, version: raceVersion });
  return writeStartListJson(
    `/api/v1/races/${raceId}/start-list`,
    {
      method: "PUT",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(raceVersion),
      },
    },
    (data) => StartListResponseSchema.parse(data),
  );
}

export async function closeStartList(
  raceId: string,
  idempotencyKey: string,
  raceVersion: number,
): Promise<RaceResponse> {
  return writeRaceJson(
    `/api/v1/races/${raceId}/start-list/close`,
    {
      method: "POST",
      body: JSON.stringify({ version: raceVersion }),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(raceVersion),
      },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

export async function openStartList(
  raceId: string,
  idempotencyKey: string,
  raceVersion: number,
): Promise<RaceResponse> {
  return writeRaceJson(
    `/api/v1/races/${raceId}/start-list/open`,
    {
      method: "POST",
      body: JSON.stringify({ version: raceVersion }),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(raceVersion),
      },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

export async function updateStartListRiderStatus(
  raceId: string,
  entryId: string,
  input: UpdateStartListRiderStatusInput,
  idempotencyKey: string,
  rowVersion: number,
): Promise<StartListResponse> {
  const body = UpdateStartListRiderStatusInputSchema.parse({ ...input, version: rowVersion });
  return writeStartListJson(
    `/api/v1/races/${raceId}/riders/${entryId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(rowVersion),
      },
    },
    (data) => StartListResponseSchema.parse(data),
  );
}

export async function createRace(
  meetingId: string,
  input: CreateRaceInput,
  idempotencyKey: string,
): Promise<RaceResponse> {
  const body = CreateRaceInputSchema.parse(input);
  return writeRaceJson(
    `/api/v1/meetings/${meetingId}/races`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

/** Create several races in one atomic, idempotent request (issue #295). */
export async function createRacesBatch(
  meetingId: string,
  input: CreateRacesBatchInput,
  idempotencyKey: string,
): Promise<CreateRacesBatchResponse> {
  const body = CreateRacesBatchInputSchema.parse(input);
  return writeRaceJson(
    `/api/v1/meetings/${meetingId}/races/batch`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => CreateRacesBatchResponseSchema.parse(data),
  );
}

export async function updateRace(
  raceId: string,
  input: UpdateRaceInput,
  idempotencyKey: string,
  expectedVersion: number,
): Promise<RaceResponse> {
  const body = UpdateRaceInputSchema.parse({ ...input, version: expectedVersion });
  return writeRaceJson(
    `/api/v1/races/${raceId}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(expectedVersion),
      },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

export async function reorderRaces(
  meetingId: string,
  races: { id: string; version: number }[],
  idempotencyKey: string,
): Promise<RacesListResponse> {
  const body = ReorderRacesInputSchema.parse({ races });
  return writeRaceJson(
    `/api/v1/meetings/${meetingId}/races/reorder`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => RacesListResponseSchema.parse(data),
  );
}

export async function shortenRace(
  raceId: string,
  input: ShortenRaceInput,
  idempotencyKey: string,
  expectedVersion: number,
): Promise<RaceResponse> {
  const body = ShortenRaceInputSchema.parse({ ...input, version: expectedVersion });
  return writeRaceJson(
    `/api/v1/races/${raceId}/shorten`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(expectedVersion),
      },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

export async function updateRaceStatus(
  raceId: string,
  input: UpdateRaceStatusInput,
  idempotencyKey: string,
  expectedVersion: number,
): Promise<RaceResponse> {
  const body = UpdateRaceStatusInputSchema.parse({ ...input, version: expectedVersion });
  return writeRaceJson(
    `/api/v1/races/${raceId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(expectedVersion),
      },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

export async function patchMeeting(
  meetingId: string,
  input: UpdateMeetingInput,
  idempotencyKey: string,
  expectedVersion: number,
): Promise<MeetingResponse> {
  const body = UpdateMeetingInputSchema.parse({ ...input, version: expectedVersion });
  return writeRaceJson(
    `/api/v1/meetings/${meetingId}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(expectedVersion),
      },
    },
    (data) => MeetingResponseSchema.parse(data),
  );
}

export async function publishMeeting(
  meetingId: string,
  idempotencyKey: string,
  expectedVersion: number,
): Promise<MeetingResponse> {
  return writeRaceJson(
    `/api/v1/meetings/${meetingId}/publish`,
    {
      method: "POST",
      body: JSON.stringify({ version: expectedVersion }),
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(expectedVersion),
      },
    },
    (data) => MeetingResponseSchema.parse(data),
  );
}

export async function fetchPointsRace(raceId: string): Promise<PointsRaceEntryResponse> {
  return requestJson(`/api/v1/races/${raceId}/points-race`, { method: "GET" }, (data) =>
    PointsRaceEntryResponseSchema.parse(data),
  );
}

export async function putSprint(
  raceId: string,
  sprintNo: number,
  input: PutSprintInput,
  idempotencyKey: string,
): Promise<SprintWriteResponse> {
  return requestJson(
    `/api/v1/races/${raceId}/sprints/${sprintNo}`,
    {
      method: "PUT",
      body: JSON.stringify(input),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => SprintWriteResponseSchema.parse(data),
  );
}

export async function createLapEvent(
  raceId: string,
  input: CreateLapEventInput,
  idempotencyKey: string,
): Promise<LapEventWriteResponse> {
  return requestJson(
    `/api/v1/races/${raceId}/lap-events`,
    {
      method: "POST",
      body: JSON.stringify(input),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => LapEventWriteResponseSchema.parse(data),
  );
}

export async function voidLapEvent(
  raceId: string,
  lapEventId: string,
  idempotencyKey: string,
  reason?: string,
): Promise<LapEventWriteResponse> {
  return requestJson(
    `/api/v1/races/${raceId}/lap-events/${lapEventId}/void`,
    {
      method: "POST",
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      ...(reason ? { body: JSON.stringify({ reason }) } : {}),
    },
    (data) => LapEventWriteResponseSchema.parse(data),
  );
}

export async function putFinalLapOrder(
  raceId: string,
  entryIds: string[],
  version: number,
  idempotencyKey: string,
  reason?: string,
): Promise<FinalLapOrderWriteResponse> {
  return requestJson(
    `/api/v1/races/${raceId}/final-lap-order`,
    {
      method: "PUT",
      body: JSON.stringify({ entryIds, version, ...(reason ? { reason } : {}) }),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => FinalLapOrderWriteResponseSchema.parse(data),
  );
}

export async function fetchBackupStatus(): Promise<BackupStatusResponse> {
  return requestJson("/api/v1/admin/backup/status", { method: "GET" }, (data) =>
    BackupStatusResponseSchema.parse(data),
  );
}

/** All meetings (System Admin only). */
export async function fetchMeetings(): Promise<MeetingResponse[]> {
  return requestJson(
    "/api/v1/meetings",
    { method: "GET" },
    (data) => MeetingsListResponseSchema.parse(data).meetings,
  );
}

/** One page of the audit log (System Admin only), newest first. */
export async function fetchAuditLog(query: Record<string, string>): Promise<AuditListResponse> {
  return requestJson(
    `/api/v1/admin/audit?${new URLSearchParams(query).toString()}`,
    { method: "GET" },
    (data) => AuditListResponseSchema.parse(data),
  );
}

/** Take a backup now (System Admin) and return the new backup status. */
export async function createBackupNow(): Promise<BackupStatusResponse> {
  return requestJson("/api/v1/admin/backup", { method: "POST" }, (data) =>
    BackupStatusResponseSchema.parse(data),
  );
}

/** Wipe the laptop (System Admin, SPEC.md 5.6). This browser's own drafts go too. */
export async function wipeLaptop(input: WipeRequest): Promise<WipeResponse> {
  const result = await requestJson(
    "/api/v1/admin/wipe",
    { method: "POST", body: JSON.stringify(WipeRequestSchema.parse(input)) },
    (data) => WipeResponseSchema.parse(data),
  );
  clearAllDrafts();
  return result;
}

/** 409 from sign-off: the results changed under the official, or gaps need confirming. */
export type SignOffConflictError =
  | (ApiError & { code: "results_version_conflict"; results: RaceResultsResponse })
  | (ApiError & { code: "sign_off_gaps_unconfirmed"; gaps: SignOffGap[] });

export function isSignOffConflict(error: unknown): error is SignOffConflictError {
  return (
    isApiError(error) &&
    error.status === 409 &&
    ((error.code === "results_version_conflict" && "results" in error) ||
      (error.code === "sign_off_gaps_unconfirmed" && "gaps" in error))
  );
}

/** POST /races/{id}/sign-off (SPEC.md 4.7, 6.1). Throws a SignOffConflictError on 409 conflicts. */
export async function signOffRace(
  raceId: string,
  input: SignOffInput,
  idempotencyKey: string,
): Promise<SignOffResponse> {
  const body = SignOffInputSchema.parse(input);
  const response = await deviceFetch(`/api/v1/races/${encodeId(raceId)}/sign-off`, {
    method: "POST",
    credentials: "same-origin",
    body: JSON.stringify(body),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
    },
  });
  if (response.status === 409) {
    const raw: unknown = await response.json();
    const version = SignOffVersionConflictResponseSchema.safeParse(raw);
    if (version.success) {
      throw {
        status: 409,
        code: "results_version_conflict",
        message: version.data.error.message,
        results: version.data.results,
      } satisfies SignOffConflictError;
    }
    const gaps = SignOffGapsResponseSchema.safeParse(raw);
    if (gaps.success) {
      throw {
        status: 409,
        code: "sign_off_gaps_unconfirmed",
        message: gaps.data.error.message,
        gaps: gaps.data.gaps,
      } satisfies SignOffConflictError;
    }
    throw await parseError(
      new Response(JSON.stringify(raw), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  return SignOffResponseSchema.parse(await response.json());
}

/** POST /races/{id}/reopen: PC only, official → corrected, reason audited. */
export async function reopenRace(
  raceId: string,
  input: ReopenInput,
  idempotencyKey: string,
): Promise<RaceResponse> {
  const body = ReopenInputSchema.parse(input);
  return requestJson(
    `/api/v1/races/${encodeId(raceId)}/reopen`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => RaceResponseSchema.parse(data),
  );
}

export type FinishOrderVersionConflictError = ApiError & {
  code: "version_conflict";
  current: FinishOrderResponse;
};

export function isFinishOrderVersionConflict(
  error: unknown,
): error is FinishOrderVersionConflictError {
  return (
    isApiError(error) &&
    error.status === 409 &&
    error.code === "version_conflict" &&
    "current" in error &&
    FinishOrderResponseSchema.safeParse((error as FinishOrderVersionConflictError).current).success
  );
}

export async function fetchFinishOrder(raceId: string): Promise<FinishOrderResponse> {
  return requestJson(`/api/v1/races/${encodeId(raceId)}/finish-order`, { method: "GET" }, (data) =>
    FinishOrderResponseSchema.parse(data),
  );
}

async function writeFinishOrderJson(
  path: string,
  body: unknown,
  idempotencyKey: string,
  version: number,
): Promise<FinishOrderResponse> {
  const response = await deviceFetch(path, {
    credentials: "same-origin",
    method: "PUT",
    body: JSON.stringify(body),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
      [IF_MATCH_HEADER]: String(version),
    },
  });
  if (response.status === 409) {
    const raw: unknown = await response.json();
    const conflict = FinishOrderVersionConflictResponseSchema.safeParse(raw);
    if (conflict.success) {
      throw {
        status: 409,
        code: "version_conflict",
        message: conflict.data.error.message,
        current: conflict.data.current,
      } satisfies FinishOrderVersionConflictError;
    }
    throw await parseError(
      new Response(JSON.stringify(raw), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }
  if (!response.ok) {
    throw await parseError(response);
  }
  return FinishOrderResponseSchema.parse(await response.json());
}

export async function putFinishOrder(
  raceId: string,
  input: PutFinishOrderInput,
  idempotencyKey: string,
  finishOrderVersion: number,
): Promise<FinishOrderResponse> {
  const body = PutFinishOrderInputSchema.parse({ ...input, version: finishOrderVersion });
  return writeFinishOrderJson(
    `/api/v1/races/${encodeId(raceId)}/finish-order`,
    body,
    idempotencyKey,
    finishOrderVersion,
  );
}

export async function putWinnerTime(
  raceId: string,
  input: PutWinnerTimeInput,
  idempotencyKey: string,
  winnerTimeVersion: number,
): Promise<FinishOrderResponse> {
  const body = PutWinnerTimeInputSchema.parse({ ...input, version: winnerTimeVersion });
  return writeFinishOrderJson(
    `/api/v1/races/${encodeId(raceId)}/winner-time`,
    body,
    idempotencyKey,
    winnerTimeVersion,
  );
}

export async function fetchBranding(meetingId: string): Promise<BrandingResponse> {
  return requestJson(`/api/v1/meetings/${encodeId(meetingId)}/branding`, undefined, (data) =>
    BrandingResponseSchema.parse(data),
  );
}

/** Every branding write sends the branding version it was based on (SPEC.md 6.1). */
function writeBranding(
  meetingId: string,
  path: string,
  init: { method: string; body?: BodyInit; contentType?: string },
  version: number,
  idempotencyKey: string,
): Promise<BrandingResponse> {
  return requestJson(
    `/api/v1/meetings/${encodeId(meetingId)}/branding${path}`,
    {
      method: init.method,
      headers: {
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
        [IF_MATCH_HEADER]: String(version),
        ...(init.contentType ? { "Content-Type": init.contentType } : {}),
      },
      ...(init.body === undefined ? {} : { body: init.body }),
    },
    (data) => BrandingResponseSchema.parse(data),
  );
}

export async function putBranding(
  meetingId: string,
  input: UpdateBrandingInput,
  version: number,
  idempotencyKey: string,
): Promise<BrandingResponse> {
  const body = JSON.stringify(UpdateBrandingInputSchema.parse(input));
  return writeBranding(meetingId, "", { method: "PUT", body }, version, idempotencyKey);
}

/** Upload the event logo, or remove it with `null`. */
export async function putBrandingLogo(
  meetingId: string,
  file: File | null,
  version: number,
  idempotencyKey: string,
): Promise<BrandingResponse> {
  const init = file ? { method: "PUT", body: file, contentType: file.type } : { method: "DELETE" };
  return writeBranding(meetingId, "/logo", init, version, idempotencyKey);
}

export async function addBrandingSponsor(
  meetingId: string,
  name: string,
  file: File,
  version: number,
  idempotencyKey: string,
): Promise<BrandingResponse> {
  return writeBranding(
    meetingId,
    `/sponsors?name=${encodeURIComponent(name)}`,
    { method: "POST", body: file, contentType: file.type },
    version,
    idempotencyKey,
  );
}

/** Rename or move a sponsor, or remove it with `null`. */
export async function changeBrandingSponsor(
  meetingId: string,
  sponsorId: string,
  patch: UpdateSponsorInput | null,
  version: number,
  idempotencyKey: string,
): Promise<BrandingResponse> {
  const init = patch
    ? { method: "PATCH", body: JSON.stringify(UpdateSponsorInputSchema.parse(patch)) }
    : { method: "DELETE" };
  return writeBranding(
    meetingId,
    `/sponsors/${encodeId(sponsorId)}`,
    init,
    version,
    idempotencyKey,
  );
}
