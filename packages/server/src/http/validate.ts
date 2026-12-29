import { formatZodError, type ApiErrorResponse } from "@tcs/shared";
import type { FastifyReply } from "fastify";
import { sendApiError } from "./errors.js";

/** Minimal Zod-like schema surface used for request validation. */
export type RequestSchema<T> = {
  safeParse: (
    value: unknown,
  ) =>
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
};

export type ParseOk<T> = { ok: true; data: T };
export type ParseFail = { ok: false; message: string };
export type ValidateOk<T> = { ok: true; data: T };
export type ValidateFail = { ok: false; response: FastifyReply };

/**
 * Parse a value against a shared Zod schema without writing a response.
 * Use when the caller must choose the HTTP status (e.g. rate-limited login).
 */
export function parseWithSchema<T>(
  schema: RequestSchema<T>,
  value: unknown,
  fallbackPath: "body" | "query" | "params" = "body",
): ParseOk<T> | ParseFail {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, message: formatZodError(parsed.error, fallbackPath) };
  }
  return { ok: true, data: parsed.data };
}

/**
 * Validate a request body, query, or path params against a shared Zod schema.
 * On failure, sends a structured 400 `bad_request` ApiErrorResponse.
 */
type ZodIssueLike = {
  path: PropertyKey[];
  message: string;
  params?: Record<string, unknown>;
};

function pickValidationIssue(issues: ZodIssueLike[]): ZodIssueLike | undefined {
  return issues.find((issue) => {
    const code = issue.params?.tcsApiCode;
    return typeof code === "string" && code.length > 0;
  });
}

function apiErrorCodeFromIssue(issue: ZodIssueLike | undefined): string {
  const code = issue?.params?.tcsApiCode;
  if (typeof code === "string" && code.length > 0) {
    return code;
  }
  return "bad_request";
}

export function validateRequest<T>(
  schema: RequestSchema<T>,
  value: unknown,
  reply: FastifyReply,
  fallbackPath: "body" | "query" | "params" = "body",
): ValidateOk<T> | ValidateFail {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = pickValidationIssue(parsed.error.issues) ?? parsed.error.issues[0];
    const message = issue
      ? formatZodError({ issues: [issue] }, fallbackPath)
      : formatZodError(parsed.error, fallbackPath);
    const code = apiErrorCodeFromIssue(issue);
    return {
      ok: false,
      response: sendApiError(reply, 400, code, message),
    };
  }
  return { ok: true, data: parsed.data };
}

/** Shape of a 400 validation failure for documentation / tests. */
export type ValidationErrorResponse = ApiErrorResponse;
