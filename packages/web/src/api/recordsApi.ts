import {
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  RecordsImportDryRunResponseSchema,
  RecordsImportResponseSchema,
  RecordsListOfficialResponseSchema,
  RecordsLockResponseSchema,
  RecordsMappingPutResponseSchema,
  RecordsMappingResponseSchema,
  type ApiError as SharedApiError,
  type RecordsImportBody,
  type RecordsImportDryRunResponse,
  type RecordsImportResponse,
  type RecordsListOfficialResponse,
  type RecordsLockResponse,
  type RecordsMappingPutBody,
  type RecordsMappingPutResponse,
  type RecordsMappingResponse,
} from "@tcs/shared";
import { deviceFetch } from "../deviceFetch";

export type RecordsApiError = SharedApiError & { status: number };

async function parseError(response: Response): Promise<RecordsApiError> {
  try {
    const body = ApiErrorResponseSchema.parse(await response.json());
    return { status: response.status, code: body.error.code, message: body.error.message };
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
  return parse(await response.json());
}

export function isRecordsApiError(error: unknown): error is RecordsApiError {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    "code" in error &&
    "message" in error
  );
}

export async function fetchRecords(meetingId: string): Promise<RecordsListOfficialResponse> {
  return requestJson(`/api/v1/meetings/${meetingId}/records`, { method: "GET" }, (data) =>
    RecordsListOfficialResponseSchema.parse(data),
  );
}

export async function dryRunRecordsImport(
  meetingId: string,
  body: RecordsImportBody,
): Promise<RecordsImportDryRunResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/records/import?dry_run=true`,
    { method: "POST", body: JSON.stringify(body) },
    (data) => RecordsImportDryRunResponseSchema.parse(data),
  );
}

export async function commitRecordsImport(
  meetingId: string,
  body: RecordsImportBody,
  idempotencyKey: string,
): Promise<RecordsImportResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/records/import`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => RecordsImportResponseSchema.parse(data),
  );
}

export async function fetchRecordsMapping(meetingId: string): Promise<RecordsMappingResponse> {
  return requestJson(`/api/v1/meetings/${meetingId}/records/mapping`, { method: "GET" }, (data) =>
    RecordsMappingResponseSchema.parse(data),
  );
}

export async function saveRecordsMapping(
  meetingId: string,
  body: RecordsMappingPutBody,
  idempotencyKey: string,
): Promise<RecordsMappingPutResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/records/mapping`,
    {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => RecordsMappingPutResponseSchema.parse(data),
  );
}

export async function lockMeetingRecords(
  meetingId: string,
  idempotencyKey: string,
): Promise<RecordsLockResponse> {
  return requestJson(
    `/api/v1/meetings/${meetingId}/records/lock`,
    {
      method: "POST",
      body: JSON.stringify({}),
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    },
    (data) => RecordsLockResponseSchema.parse(data),
  );
}

export async function fileToRecordsImportBody(
  file: File,
  scope: RecordsImportBody["scope"],
  options?: { province?: string; sheetGender?: "M" | "W" },
): Promise<RecordsImportBody> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const fileBase64 = btoa(binary);
  const lower = file.name.toLowerCase();
  const sheetGender =
    options?.sheetGender ??
    (lower.includes("women") ? "W" : lower.includes("men") ? "M" : undefined);
  return {
    fileName: file.name,
    fileBase64,
    scope,
    ...(options?.province ? { province: options.province } : {}),
    ...(lower.endsWith(".csv") && sheetGender ? { sheetGender } : {}),
  };
}
