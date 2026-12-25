import type { AuditEntry } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";

export type ListAuditEntriesFilter = {
  meetingId?: string;
  raceId?: string;
  action?: string;
  entity?: string;
  entityId?: string;
  actorRole?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
};

export type ListAuditEntriesResult = {
  entries: AuditEntry[];
  total: number;
};

type AuditLogRow = {
  id: number;
  at: string;
  meeting_id: string | null;
  race_id: string | null;
  actor_token_id: string | null;
  actor_role: string;
  actor_name: string | null;
  action: string;
  entity: string;
  entity_id: string;
  before: string | null;
  after: string | null;
  reason: string | null;
};

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

function parseJsonState(raw: string | null): unknown {
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function mapRow(row: AuditLogRow): AuditEntry {
  return {
    id: row.id,
    at: row.at,
    meetingId: row.meeting_id,
    raceId: row.race_id,
    actorTokenId: row.actor_token_id,
    actorRole: row.actor_role,
    actorName: row.actor_name,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id,
    before: parseJsonState(row.before),
    after: parseJsonState(row.after),
    reason: row.reason,
  };
}

function clampLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT;
  }
  const rounded = Math.trunc(raw);
  if (rounded < 1) {
    return 1;
  }
  return Math.min(rounded, MAX_LIMIT);
}

function clampOffset(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return 0;
  }
  return Math.max(0, Math.trunc(raw));
}

/** Read audit rows with optional filters (System Admin API). */
export function listAuditEntries(
  db: SqliteDatabase,
  filter: ListAuditEntriesFilter = {},
): ListAuditEntriesResult {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filter.meetingId !== undefined) {
    where.push("meeting_id = ?");
    params.push(filter.meetingId);
  }
  if (filter.raceId !== undefined) {
    where.push("race_id = ?");
    params.push(filter.raceId);
  }
  if (filter.action !== undefined) {
    where.push("action = ?");
    params.push(filter.action);
  }
  if (filter.entity !== undefined) {
    where.push("entity = ?");
    params.push(filter.entity);
  }
  if (filter.entityId !== undefined) {
    where.push("entity_id = ?");
    params.push(filter.entityId);
  }
  if (filter.actorRole !== undefined) {
    where.push("actor_role = ?");
    params.push(filter.actorRole);
  }
  if (filter.from !== undefined) {
    where.push("at >= ?");
    params.push(filter.from);
  }
  if (filter.to !== undefined) {
    where.push("at <= ?");
    params.push(filter.to);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const limit = clampLimit(filter.limit);
  const offset = clampOffset(filter.offset);

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS total FROM AuditLog ${whereSql}`)
    .get(...params) as {
    total: number;
  };

  const rows = db
    .prepare(
      `SELECT
        id, at, meeting_id, race_id, actor_token_id, actor_role, actor_name,
        action, entity, entity_id, before, after, reason
      FROM AuditLog
      ${whereSql}
      ORDER BY id DESC
      LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as AuditLogRow[];

  return {
    entries: rows.map(mapRow),
    total: Number(totalRow.total),
  };
}
