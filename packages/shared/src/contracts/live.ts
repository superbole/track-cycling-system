import { z } from "zod";
import { CategoryIdSchema } from "./categories.js";
import { DisciplineSchema } from "./entries.js";
import { DistanceUnitSchema, RaceStatusSchema } from "./races.js";

/** SSE event names for `GET /api/v1/live/{meetingId}/events` (SPEC.md 6.3). */
export const LIVE_EVENT_TYPES = [
  "race.updated",
  "results.updated",
  "status.updated",
  "record.flagged",
  "meeting.updated",
] as const;

export const LiveEventTypeSchema = z.enum(LIVE_EVENT_TYPES);
export type LiveEventType = z.infer<typeof LiveEventTypeSchema>;

/** Server sends `heartbeat` this often (SPEC.md 6.3). */
export const LIVE_HEARTBEAT_INTERVAL_MS = 15_000;
/** Client shows "reconnecting" when nothing arrives for this long (issue #19 rule 4). */
export const LIVE_STALE_AFTER_MS = 40_000;

/**
 * Event data never carries CSA ID or internal ids (SPEC.md 6.3). `eventNo` is the
 * programme number the live screen already shows. Clients refetch on any event.
 */
export const LiveEventDataSchema = z.object({
  eventNo: z.number().int().positive().optional(),
});
export type LiveEventData = z.infer<typeof LiveEventDataSchema>;

/** Query for the events stream: resume after this event id (snapshot's `lastEventId`). */
export const LiveEventsQuerySchema = z.object({
  after: z.string().min(1).max(100).optional(),
});
export type LiveEventsQuery = z.infer<typeof LiveEventsQuerySchema>;

export const LiveSnapshotRaceSchema = z.object({
  eventNo: z.number().int().positive(),
  discipline: DisciplineSchema,
  round: z.string().nullable(),
  raceGroup: z.string(),
  categories: z.array(CategoryIdSchema),
  distanceValue: z.number().positive(),
  distanceUnit: DistanceUnitSchema,
  startTime: z.string().nullable(),
  status: RaceStatusSchema,
  cancelReason: z.string().nullable(),
});
export type LiveSnapshotRace = z.infer<typeof LiveSnapshotRaceSchema>;

/** Full current state for (re)load. `lastEventId` pairs with `?after=` (issue #19 rule 2). */
export const LiveSnapshotResponseSchema = z.object({
  lastEventId: z.string().min(1),
  meeting: z.object({
    name: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    venue: z.string().nullable(),
  }),
  races: z.array(LiveSnapshotRaceSchema),
});
export type LiveSnapshotResponse = z.infer<typeof LiveSnapshotResponseSchema>;

/** Query for the live display: pin one race by programme number (default: the current race). */
export const LiveDisplayQuerySchema = z.object({
  eventNo: z.coerce.number().int().positive().optional(),
});
export type LiveDisplayQuery = z.infer<typeof LiveDisplayQuerySchema>;

/**
 * One rider on the live screen. Public fields only: no CSA ID, no internal ids
 * (SPEC.md 1.3 item 4, 5.6). `name` is the full name.
 */
export const LiveDisplayRowSchema = z.object({
  position: z.number().int().positive().nullable(),
  raceNumber: z.string(),
  name: z.string(),
  categoryId: CategoryIdSchema,
  categoryName: z.string(),
  provinceOrClub: z.string(),
  totalPoints: z.number().int().nullable(),
  /** Points scored in the latest saved sprint (Points Race only). */
  lastSprintPoints: z.number().int().nullable(),
  winnerTimeMs: z.number().int().nonnegative().nullable(),
  status: z.string().nullable(),
  recordFlag: z.enum([
    "none",
    "provincial_equalled",
    "provincial_broken",
    "national_equalled",
    "national_broken",
  ]),
  recordSignedOff: z.boolean(),
});
export type LiveDisplayRow = z.infer<typeof LiveDisplayRowSchema>;

export const LiveDisplayCategoryGroupSchema = z.object({
  categoryId: CategoryIdSchema,
  name: z.string(),
  rows: z.array(LiveDisplayRowSchema),
});

export const LiveDisplayRaceSchema = z.object({
  eventNo: z.number().int().positive(),
  discipline: DisciplineSchema,
  round: z.string().nullable(),
  raceGroup: z.string(),
  categories: z.array(CategoryIdSchema),
  distanceValue: z.number().positive(),
  distanceUnit: DistanceUnitSchema,
  status: RaceStatusSchema,
  cancelReason: z.string().nullable(),
  /** Latest sprint with saved places, and how many sprints the race has (Points Race). */
  sprintNo: z.number().int().positive().nullable(),
  sprintCount: z.number().int().nonnegative().nullable(),
  /** One overall order as ridden. */
  overall: z.array(LiveDisplayRowSchema),
  /** Category split: only once the race is provisional or later (SPEC.md 4.6). */
  categoryGroups: z.array(LiveDisplayCategoryGroupSchema).nullable(),
  /** "Not checked against records" text where it applies (SPEC.md 4.4). */
  recordCheckMessage: z.string().nullable(),
});
export type LiveDisplayRace = z.infer<typeof LiveDisplayRaceSchema>;

export const LiveDisplayNextRaceSchema = z.object({
  eventNo: z.number().int().positive(),
  discipline: DisciplineSchema,
  round: z.string().nullable(),
  raceGroup: z.string(),
  startTime: z.string().nullable(),
  status: RaceStatusSchema,
});
export type LiveDisplayNextRace = z.infer<typeof LiveDisplayNextRaceSchema>;

/** Branding around the results (#273). Null values mean: use the standard look. */
export const LiveDisplayBrandingSchema = z.object({
  eventName: z.string().nullable(),
  logoUrl: z.string().nullable(),
  primaryColour: z.string().nullable(),
  accentColour: z.string().nullable(),
  primaryTextColour: z.string().nullable(),
  sponsors: z.array(z.object({ name: z.string(), imageUrl: z.string() })),
});
export type LiveDisplayBranding = z.infer<typeof LiveDisplayBrandingSchema>;

/** `GET /api/v1/live/{meetingId}/display`: everything the live screen shows. */
export const LiveDisplayResponseSchema = z.object({
  meetingName: z.string(),
  branding: LiveDisplayBrandingSchema,
  race: LiveDisplayRaceSchema.nullable(),
  nextRaces: z.array(LiveDisplayNextRaceSchema),
});
export type LiveDisplayResponse = z.infer<typeof LiveDisplayResponseSchema>;
