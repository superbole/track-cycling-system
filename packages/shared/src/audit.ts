import { z } from "zod";

/**
 * UTC ISO-8601 timestamp as stored in AuditLog.at (server time, UTC).
 * Examples: `2026-12-25T10:00:00.000Z`, `2026-12-25T10:00:00Z`.
 * Date-only values and non-UTC offsets are rejected.
 */
export const UtcIsoTimestampSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/,
    "Must be a UTC ISO-8601 timestamp (e.g. 2026-12-25T10:00:00.000Z)",
  )
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Must be a valid UTC ISO-8601 timestamp",
  });

export const AuditEntrySchema = z.object({
  id: z.number().int().positive(),
  at: z.string().min(1),
  meetingId: z.string().nullable(),
  raceId: z.string().nullable(),
  actorTokenId: z.string().nullable(),
  actorRole: z.string().min(1),
  actorName: z.string().nullable(),
  action: z.string().min(1),
  entity: z.string().min(1),
  entityId: z.string().min(1),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  reason: z.string().nullable(),
});

export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const AuditListResponseSchema = z.object({
  entries: z.array(AuditEntrySchema),
  total: z.number().int().nonnegative(),
});

export type AuditListResponse = z.infer<typeof AuditListResponseSchema>;

const optionalQueryString = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return value;
}, z.string().min(1).optional());

const optionalLimit = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return value;
}, z.coerce.number().int().min(1).max(500).optional());

const optionalOffset = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return value;
}, z.coerce.number().int().min(0).optional());

const optionalUtcIso = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return value;
}, UtcIsoTimestampSchema.optional());

/**
 * Query string for GET /api/v1/admin/audit.
 * `from` and `to` are UTC ISO-8601 strings compared against AuditLog.at (UTC).
 */
export const AuditListQuerySchema = z.object({
  meeting_id: optionalQueryString,
  race_id: optionalQueryString,
  action: optionalQueryString,
  entity: optionalQueryString,
  entity_id: optionalQueryString,
  actor_role: optionalQueryString,
  from: optionalUtcIso,
  to: optionalUtcIso,
  limit: optionalLimit,
  offset: optionalOffset,
});

export type AuditListQuery = z.infer<typeof AuditListQuerySchema>;
