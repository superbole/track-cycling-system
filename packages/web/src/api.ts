import {
  AdminSetupStatusSchema,
  AuthMeResponseSchema,
  IssuedTokenResponseSchema,
  MeetingResponseSchema,
  OfficialResponseSchema,
  type AdminSetupStatus,
  type AuthMeResponse,
  type CreateMeetingInput,
  type CreateMeetingOfficialBody,
  type IssuedTokenResponse,
  type MeetingResponse,
  type OfficialResponse,
  type OfficialRole,
  SYSTEM_ADMIN_ROLE,
} from "@tcs/shared";

export type ApiError = {
  status: number;
  code: string;
  message: string;
};

async function parseError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string } };
    return {
      status: response.status,
      code: body.error?.code ?? "request_failed",
      message: body.error?.message ?? `Request failed (${response.status})`,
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
    return parse(null);
  }
  return parse(await response.json());
}

export function isApiError(error: unknown): error is ApiError {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "message" in error &&
    typeof (error as ApiError).message === "string"
  );
}

export async function fetchAuthMe(): Promise<AuthMeResponse> {
  return requestJson("/api/v1/auth/me", { method: "GET" }, (data) =>
    AuthMeResponseSchema.parse(data),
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
