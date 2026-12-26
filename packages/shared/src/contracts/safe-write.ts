import { z } from "zod";
import { CreateMeetingInputSchema, MeetingResponseSchema } from "./admin.js";

/** Header names for safe writes (SPEC.md 6.1). */
export const IDEMPOTENCY_KEY_HEADER = "idempotency-key" as const;
export const IF_MATCH_HEADER = "if-match" as const;

/** Idempotency keys older than this are removed (SPEC.md 3.2 IdempotencyKey). */
export const IDEMPOTENCY_KEY_TTL_MS = 24 * 60 * 60 * 1000;

/** Idempotency-Key header value: 1–128 printable non-space ASCII characters. */
export const IdempotencyKeySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7E]+$/, "Must be printable ASCII without spaces");

export type IdempotencyKey = z.infer<typeof IdempotencyKeySchema>;

/**
 * PATCH /api/v1/meetings/{id} body (SPEC.md 6.2).
 * `version` may be sent here or via the If-Match header (SPEC.md 6.1).
 */
export const UpdateMeetingInputSchema = CreateMeetingInputSchema.partial().extend({
  version: z.number().int().nonnegative().optional(),
});

export type UpdateMeetingInput = z.infer<typeof UpdateMeetingInputSchema>;

/**
 * 409 Conflict when If-Match / body version is stale (SPEC.md 6.1).
 * Includes the current server copy so the client can reload and compare.
 */
export const VersionConflictResponseSchema = z.object({
  error: z.object({
    code: z.literal("version_conflict"),
    message: z.string().min(1),
  }),
  current: z.unknown(),
});

export type VersionConflictResponse = z.infer<typeof VersionConflictResponseSchema>;

/** Typed 409 body when the conflicting resource is a meeting. */
export const MeetingVersionConflictResponseSchema = VersionConflictResponseSchema.extend({
  current: MeetingResponseSchema,
});

export type MeetingVersionConflictResponse = z.infer<typeof MeetingVersionConflictResponseSchema>;

export function versionConflictResponse(
  message: string,
  current: unknown,
): VersionConflictResponse {
  return VersionConflictResponseSchema.parse({
    error: { code: "version_conflict", message },
    current,
  });
}
