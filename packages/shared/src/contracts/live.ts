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
