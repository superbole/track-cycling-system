import {
  LIVE_HEARTBEAT_INTERVAL_MS,
  LiveDisplayQuerySchema,
  LiveDisplayResponseSchema,
  LiveEventsQuerySchema,
  LiveSnapshotResponseSchema,
  MeetingIdParamsSchema,
} from "@tcs/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getMeetingById, type ResolveAuth } from "../auth/index.js";
import type { SqliteDatabase } from "../db/open.js";
import { sendApiError, validateRequest } from "../http/index.js";
import { createRbacGuards } from "../rbac/index.js";
import { getRaceById, listRacesForMeeting } from "../races/store.js";
import { SECURITY_HEADERS } from "../security-headers.js";
import { buildLiveDisplay } from "./display.js";
import { LiveHub, type LiveEvent } from "./hub.js";

export type RegisterLiveRoutesOptions = {
  getDb: () => SqliteDatabase;
  resolveAuth: ResolveAuth;
  hub: LiveHub;
  demoMode?: boolean;
  /** Test hook: heartbeat period (default 15 s, SPEC.md 6.3). */
  heartbeatIntervalMs?: number;
};

function formatEvent(event: LiveEvent): string {
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const RACE_PATH = /^\/api\/v1\/races\/([^/?]+)(?:\/([^?]*))?/;
const MEETING_RACES_PATH = /^\/api\/v1\/meetings\/([^/?]+)\/(?:races|programme)/;
const MEETING_RECORDS_PATH = /^\/api\/v1\/meetings\/([^/?]+)\/records(?:\/([^?]*))?/;
const TOKEN_REVOKE_PATH = /^\/api\/v1\/tokens\/([^/?]+)\/revoke/;
const MEETING_PATH =
  /^\/api\/v1\/meetings\/([^/?]+)(?:\/publish|\/branding(?:\/[^?]*)?)?\/?(?:\?.*)?$/;

/** `record.flagged` when a race still has a record flag waiting for sign-off (SPEC.md 4.4, 6.3). */
export function publishRecordFlagged(
  db: SqliteDatabase,
  hub: LiveHub,
  meetingId: string,
  raceId: string,
  eventNo: number,
): void {
  const pending = db
    .prepare(
      `SELECT COUNT(*) AS n FROM RaceResult
       WHERE race_id = ? AND record_flag != 'none' AND record_signed_off = 0`,
    )
    .get(raceId) as { n: number };
  if (pending.n > 0) {
    hub.publish(meetingId, "record.flagged", { eventNo });
  }
}

/**
 * Publish live events after successful writes. One hook keeps the write routes
 * free of live-update plumbing. Replayed idempotent responses may publish a
 * duplicate event; clients refetch on any event, so that is harmless.
 */
function registerPublishHook(app: FastifyInstance, options: RegisterLiveRoutesOptions): void {
  app.addHook("onResponse", async (request, reply) => {
    if (request.method === "GET" || request.method === "HEAD" || reply.statusCode >= 300) {
      return;
    }
    const url = request.url;
    const revoke = TOKEN_REVOKE_PATH.exec(url);
    if (revoke?.[1]) {
      // Revoke and re-issue both end the token's open streams at once.
      options.hub.closeForToken(revoke[1]);
      return;
    }
    const race = RACE_PATH.exec(url);
    if (race?.[1]) {
      const db = options.getDb();
      const row = getRaceById(db, race[1]);
      if (!row) {
        return;
      }
      const eventNo = row.eventNo;
      const sub = race[2] ?? "";
      if (sub === "status") {
        options.hub.publish(row.meetingId, "status.updated", { eventNo });
      } else if (
        /^(results|finish-order|winner-time|sprints|lap-events|final-lap-order)/.test(sub)
      ) {
        options.hub.publish(row.meetingId, "results.updated", { eventNo });
        publishRecordFlagged(db, options.hub, row.meetingId, row.id, eventNo);
      } else if (sub === "record-sign-off") {
        options.hub.publish(row.meetingId, "results.updated", { eventNo });
      } else if (sub === "sign-off" || sub === "reopen") {
        options.hub.publish(row.meetingId, "status.updated", { eventNo });
        options.hub.publish(row.meetingId, "results.updated", { eventNo });
        publishRecordFlagged(db, options.hub, row.meetingId, row.id, eventNo);
      } else {
        options.hub.publish(row.meetingId, "race.updated", { eventNo });
      }
      return;
    }
    const meetingRaces = MEETING_RACES_PATH.exec(url);
    if (meetingRaces?.[1]) {
      options.hub.publish(meetingRaces[1], "race.updated");
      return;
    }
    const records = MEETING_RECORDS_PATH.exec(url);
    if (records?.[1]) {
      // An import or mapping change rescores stored results (#470); a dry run or lock does not.
      if (/^(import|mapping)/.test(records[2] ?? "") && !/[?&]dry_run=(true|1)/.test(url)) {
        options.hub.publish(records[1], "results.updated");
        // The import may have raised a flag; officials must confirm it like any other (#484).
        const db = options.getDb();
        const open = db
          .prepare(
            `SELECT id, event_no AS eventNo FROM Race
             WHERE meeting_id = ? AND discipline = '1500m'
               AND status IN ('racing', 'provisional', 'corrected')
             ORDER BY event_no`,
          )
          .all(records[1]) as Array<{ id: string; eventNo: number }>;
        for (const { id, eventNo } of open) {
          publishRecordFlagged(db, options.hub, records[1], id, eventNo);
        }
      }
      return;
    }
    const meeting = MEETING_PATH.exec(url);
    if (meeting?.[1]) {
      options.hub.publish(meeting[1], "meeting.updated");
    }
  });
}

/**
 * `GET /api/v1/live/{meetingId}/snapshot` and `/events` (SPEC.md 6.2, 6.3).
 * The streams write through `reply.raw`, which skips Fastify's `onSend` hook,
 * so the SPEC.md 8.1 security headers are passed to `writeHead` explicitly.
 */
export async function registerLiveRoutes(
  app: FastifyInstance,
  options: RegisterLiveRoutesOptions,
): Promise<void> {
  const guards = createRbacGuards(
    options.getDb,
    options.demoMode === true ? { demoMode: true } : {},
  );
  const heartbeatMs = options.heartbeatIntervalMs ?? LIVE_HEARTBEAT_INTERVAL_MS;

  const attachAuth = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const auth = await options.resolveAuth(request);
    if (auth) {
      request.auth = auth;
      return;
    }
    delete request.auth;
    void sendApiError(reply, 401, "unauthorized", "Authentication required");
  };
  const preHandler = [
    attachAuth,
    guards.requirePermission("view_races"),
    guards.requireMeetingScope,
  ];

  registerPublishHook(app, options);
  // Before the HTTP server drains, not after: an open stream never ends by itself, so `onClose`
  // would wait for it until the container is killed (#41).
  app.addHook("preClose", async () => {
    options.hub.closeAll();
  });

  app.get("/api/v1/live/:meetingId/snapshot", { preHandler }, async (request, reply) => {
    const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
    if (!params.ok) {
      return params.response;
    }
    const db = options.getDb();
    const meeting = getMeetingById(db, params.data.meetingId);
    if (!meeting) {
      return sendApiError(reply, 404, "not_found", "Meeting not found");
    }
    // Read the id and the state in the same tick: nothing can publish between them.
    const lastEventId = options.hub.lastEventId;
    const body = LiveSnapshotResponseSchema.parse({
      lastEventId,
      meeting: {
        name: meeting.name,
        startDate: meeting.startDate,
        endDate: meeting.endDate,
        venue: meeting.venue ?? null,
      },
      races: listRacesForMeeting(db, meeting.id).map((race) => ({
        eventNo: race.eventNo,
        discipline: race.discipline,
        round: race.round,
        raceGroup: race.raceGroup,
        categories: JSON.parse(race.categories) as string[],
        distanceValue: race.distanceValue,
        distanceUnit: race.distanceUnit,
        startTime: race.startTime,
        status: race.status,
        cancelReason: race.cancelReason,
      })),
    });
    void reply.header("Cache-Control", "no-store");
    return reply.send(body);
  });

  app.get("/api/v1/live/:meetingId/display", { preHandler }, async (request, reply) => {
    const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
    if (!params.ok) {
      return params.response;
    }
    const query = validateRequest(LiveDisplayQuerySchema, request.query ?? {}, reply, "query");
    if (!query.ok) {
      return query.response;
    }
    const db = options.getDb();
    const meeting = getMeetingById(db, params.data.meetingId);
    if (!meeting) {
      return sendApiError(reply, 404, "not_found", "Meeting not found");
    }
    const body = LiveDisplayResponseSchema.parse(buildLiveDisplay(db, meeting, query.data.eventNo));
    void reply.header("Cache-Control", "no-store");
    return reply.send(body);
  });

  app.get("/api/v1/live/:meetingId/events", { preHandler }, async (request, reply) => {
    const params = validateRequest(MeetingIdParamsSchema, request.params, reply, "params");
    if (!params.ok) {
      return params.response;
    }
    const query = validateRequest(LiveEventsQuerySchema, request.query ?? {}, reply, "query");
    if (!query.ok) {
      return query.response;
    }
    const db = options.getDb();
    const meetingId = params.data.meetingId;
    if (!getMeetingById(db, meetingId)) {
      return sendApiError(reply, 404, "not_found", "Meeting not found");
    }
    const auth = request.auth!;
    const hub = options.hub;

    // Browser reconnects send Last-Event-ID; the first connect uses ?after= from the snapshot.
    const resumeFrom = headerValue(request.headers["last-event-id"]) ?? query.data.after;

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      ...SECURITY_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    raw.write("retry: 3000\n\n");

    let closed = false;
    const live: { heartbeat?: NodeJS.Timeout; unsubscribe?: () => void } = {};
    const close = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      if (live.heartbeat) {
        clearInterval(live.heartbeat);
      }
      live.unsubscribe?.();
      raw.end();
    };
    raw.on("close", () => {
      closed = true;
      if (live.heartbeat) {
        clearInterval(live.heartbeat);
      }
      live.unsubscribe?.();
    });

    const write = (chunk: string): void => {
      if (!closed) {
        raw.write(chunk);
      }
    };

    // Replay and subscribe in the same tick (no await), so no event falls in between.
    if (resumeFrom) {
      const result = hub.replayAfter(meetingId, resumeFrom);
      if (result.kind === "resync") {
        write(`event: resync\ndata: {}\n\n`);
      } else {
        for (const event of result.events) {
          write(formatEvent(event));
        }
      }
    }
    live.unsubscribe = hub.subscribe({
      meetingId,
      sessionId: auth.sessionId,
      tokenId: auth.kind === "official" ? auth.tokenId : null,
      send: (event) => write(formatEvent(event)),
      close,
    });

    live.heartbeat = setInterval(() => {
      void (async () => {
        // Sessions can end without an explicit close (expiry, logout elsewhere).
        const still = await options.resolveAuth(request);
        if (!still || still.sessionId !== auth.sessionId) {
          close();
          return;
        }
        write(`event: heartbeat\ndata: {}\n\n`);
      })();
    }, heartbeatMs);
    live.heartbeat.unref();
    return reply;
  });
}
