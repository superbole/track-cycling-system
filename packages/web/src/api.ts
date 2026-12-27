import {
  AdminSetupStatusSchema,
  ApiErrorResponseSchema,
  AuthMeResponseSchema,
  EntriesImportDryRunResponseSchema,
  EntriesImportResponseSchema,
  EntriesListResponseSchema,
  HealthResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IssuedTokenResponseSchema,
  MeetingResponseSchema,
  OfficialResponseSchema,
  QrLoginRequestSchema,
  type AdminSetupStatus,
  type ApiError as SharedApiError,
  type AuthMeResponse,
  type CreateMeetingInput,
  type CreateMeetingOfficialBody,
  type EntriesImportDryRunResponse,
  type EntriesImportResponse,
  type EntriesListResponse,
  type HealthResponse,
  type IssuedTokenResponse,
  type MeetingResponse,
  type OfficialResponse,
  type OfficialRole,
  SYSTEM_ADMIN_ROLE,
} from "@tcs/shared";

/** Client-facing API failure: HTTP status plus the shared error envelope fields. */
export type ApiError = SharedApiError & {
  status: number;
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

async function requestJson<T>(
  path: string,
  init: RequestInit | undefined,
  parse: (data: unknown) => T,
): Promise<T> {
  const response = await fetch(path, {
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

export async function loginWithQrToken(token: string): Promise<AuthMeResponse> {
  const body = QrLoginRequestSchema.parse({ token });
  return requestJson("/api/v1/auth/qr", { method: "POST", body: JSON.stringify(body) }, (data) =>
    AuthMeResponseSchema.parse(data),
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
    `/api/v1/meetings/${meetingId}/entries/import?dry_run=true`,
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
    `/api/v1/meetings/${meetingId}/entries/import`,
    {
      method: "POST",
      body: JSON.stringify({ csv }),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => EntriesImportResponseSchema.parse(data),
  );
}

export async function fetchMeetingEntries(meetingId: string): Promise<EntriesListResponse> {
  return requestJson(`/api/v1/meetings/${meetingId}/entries`, { method: "GET" }, (data) =>
    EntriesListResponseSchema.parse(data),
  );
}

export async function fetchMeeting(meetingId: string): Promise<MeetingResponse> {
  return requestJson(`/api/v1/meetings/${meetingId}`, { method: "GET" }, (data) =>
    MeetingResponseSchema.parse(data),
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

export async function createOfficial(
  meetingId: string,
  body: CreateMeetingOfficialBody,
): Promise<OfficialResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/officials`,
    { method: "POST", body: JSON.stringify(body) },
    (data) => OfficialResponseSchema.parse(data),
  );
}

export async function generateOfficialToken(
  meetingId: string,
  officialId: string,
): Promise<IssuedTokenResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/tokens/generate`,
    { method: "POST", body: JSON.stringify({ officialId }) },
    (data) => IssuedTokenResponseSchema.parse(data),
  );
}
