import { z } from "zod";
import { ROLES } from "../permissions.js";

/**
 * Shared API error envelope (SPEC.md 6.1).
 * Every JSON error response uses this shape with an appropriate HTTP status.
 */
export const ApiErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;

export const ApiErrorResponseSchema = z.object({
  error: ApiErrorSchema,
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

/** UUID path/body identifiers used across meeting-scoped routes. */
export const UuidSchema = z.string().uuid();

/**
 * Format the first Zod issue into a stable `message` for ApiErrorResponse.
 * Used by the server for 400 validation failures and by tests.
 */
export function formatZodError(
  error: { issues: Array<{ path: PropertyKey[]; message: string }> },
  fallbackPath = "body",
): string {
  const first = error.issues[0];
  if (!first) {
    return `${fallbackPath}: Invalid input`;
  }
  const path = first.path.map(String).join(".") || fallbackPath;
  return `${path}: ${first.message}`;
}

/** Build a parsed API error envelope (throws if shape is wrong). */
export function apiErrorResponse(code: string, message: string): ApiErrorResponse {
  return ApiErrorResponseSchema.parse({ error: { code, message } });
}

/**
 * Reason on a result write, kept in the audit row. Required for every role while the race is
 * `corrected` (400 `correction_reason_required`); optional otherwise. The PC review screen
 * always sends one (SPEC.md 6.5 C).
 */
export const CorrectionReasonSchema = z.string().trim().min(1).max(500);

/**
 * Role that last saved a resource, so a conflict found after a reload can still name it
 * (SPEC.md 6.4). A role only, never a name; null when nothing was audited yet.
 */
export const ChangedByRoleSchema = z.enum(ROLES).nullable();
