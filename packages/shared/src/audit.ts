import { z } from "zod";

/** Roles that can appear on an audit actor or session (SPEC.md 5.2, 5.4). */
export const ActorRoleSchema = z.enum([
  "system_admin",
  "race_secretary",
  "judge",
  "judge_referee",
  "pc",
  "race_director",
  "live_screen",
]);

export type ActorRole = z.infer<typeof ActorRoleSchema>;

export const OFFICIAL_ROLES = [
  "race_secretary",
  "judge",
  "judge_referee",
  "pc",
  "race_director",
  "live_screen",
] as const satisfies ReadonlyArray<Exclude<ActorRole, "system_admin">>;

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
