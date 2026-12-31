import {
  canPerform,
  decidePermission,
  type PermissionAction,
  type PermissionDecision,
} from "@tcs/shared";
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import type { SqliteDatabase } from "../db/open.js";
import { getRaceById } from "../races/store.js";
import { resolveRolesForAuth } from "./load-roles.js";
import type { RequestAuth, ResolvedRoles } from "./types.js";

export type GetDatabase = () => SqliteDatabase;

export type CreateRbacGuardsOptions = {
  /** TCS_DEMO_MODE on the server; gates admin session demo_role overlay. */
  demoMode?: boolean;
};

export type RbacGuards = {
  requireAnyPermission: (actions: readonly PermissionAction[]) => preHandlerHookHandler;
  /**
   * Fastify preHandler: require a session and permission for `action`.
   * Loads roles from SQLite on every request for official sessions.
   */
  requirePermission: (action: PermissionAction) => preHandlerHookHandler;
  /**
   * Load and attach `request.rbac` without checking a specific action.
   * Useful for read routes that still need the caller's roles.
   */
  attachRoles: preHandlerHookHandler;
  /**
   * Official sessions may only touch `params.meetingId` matching their session
   * meeting (SPEC.md 5.1). System Admin is unscoped. Call after auth.
   */
  requireMeetingScope: preHandlerHookHandler;
  /**
   * Officials may only access races in their session meeting (`params.raceId`).
   * System Admin is unscoped. Returns 404 when the race does not exist.
   */
  requireRaceMeetingScope: preHandlerHookHandler;
  /** Pure check against already-resolved roles (for handlers / tests). */
  assertPermission: (roles: ResolvedRoles["roles"], action: PermissionAction) => PermissionDecision;
};

const UNAUTHORIZED_BODY = {
  error: {
    code: "unauthorized",
    message: "Authentication required",
  },
} as const;

const FORBIDDEN_BODY = {
  error: {
    code: "forbidden",
    message: "You do not have permission to perform this action",
  },
} as const;

function readAuth(request: FastifyRequest): RequestAuth | undefined {
  return request.auth;
}

function sendUnauthorized(reply: FastifyReply): FastifyReply {
  return reply.status(401).send(UNAUTHORIZED_BODY);
}

function sendForbidden(reply: FastifyReply): FastifyReply {
  return reply.status(403).send(FORBIDDEN_BODY);
}

/**
 * Build reusable RBAC guards. Pass a `getDb` so restore/reopen can swap the handle.
 * Wire `requirePermission(...)` on every write route (and on admin-only reads).
 */
export function createRbacGuards(
  getDb: GetDatabase,
  options: CreateRbacGuardsOptions = {},
): RbacGuards {
  const demoMode = options.demoMode === true;
  const resolveAndAttach = (request: FastifyRequest): ResolvedRoles | undefined => {
    const auth = readAuth(request);
    if (!auth) {
      return undefined;
    }
    const resolved = resolveRolesForAuth(getDb(), auth, { demoMode });
    request.rbac = resolved;
    return resolved;
  };

  const attachRoles: preHandlerHookHandler = async (request, reply) => {
    const resolved = resolveAndAttach(request);
    if (!resolved) {
      return sendUnauthorized(reply);
    }
  };

  const requirePermission = (action: PermissionAction): preHandlerHookHandler => {
    return async (request, reply) => {
      const resolved = resolveAndAttach(request);
      if (!resolved) {
        return sendUnauthorized(reply);
      }

      if (!canPerform(resolved.roles, action)) {
        return sendForbidden(reply);
      }
    };
  };

  const requireMeetingScope: preHandlerHookHandler = async (request, reply) => {
    const auth = readAuth(request);
    if (!auth) {
      return sendUnauthorized(reply);
    }
    if (auth.kind === "system_admin") {
      return;
    }
    const params = request.params as { meetingId?: string } | undefined;
    const meetingId = params?.meetingId;
    if (!meetingId || meetingId !== auth.meetingId) {
      return sendForbidden(reply);
    }
  };

  const requireRaceMeetingScope: preHandlerHookHandler = async (request, reply) => {
    const auth = readAuth(request);
    if (!auth) {
      return sendUnauthorized(reply);
    }
    if (auth.kind === "system_admin") {
      return;
    }
    const params = request.params as { raceId?: string } | undefined;
    const raceId = params?.raceId;
    if (!raceId) {
      return sendForbidden(reply);
    }
    const race = getRaceById(getDb(), raceId);
    // Same response for a missing race and a race in another meeting, so an
    // official cannot probe which race ids exist elsewhere.
    if (!race || auth.meetingId !== race.meetingId) {
      return sendForbidden(reply);
    }
  };

  const requireAnyPermission = (actions: readonly PermissionAction[]): preHandlerHookHandler => {
    return async (request, reply) => {
      const resolved = resolveAndAttach(request);
      if (!resolved) {
        return sendUnauthorized(reply);
      }
      if (!actions.some((action) => canPerform(resolved.roles, action))) {
        return sendForbidden(reply);
      }
    };
  };

  return {
    requirePermission,
    requireAnyPermission,
    attachRoles,
    requireMeetingScope,
    requireRaceMeetingScope,
    assertPermission: (roles, action) => decidePermission(roles, action),
  };
}
