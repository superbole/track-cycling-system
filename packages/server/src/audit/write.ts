import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";

export type AuditActor = {
  /** Null for System Admin (SPEC.md 3.2 AuditLog). */
  tokenId?: string | null;
  role: string;
  name?: string | null;
};

export type WriteAuditEntryInput = {
  /** Defaults to server UTC now. */
  at?: string;
  meetingId?: string | null;
  raceId?: string | null;
  actor: AuditActor;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
};

export type WrittenAuditEntry = {
  id: number;
  at: string;
};

function encodeJsonState(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return JSON.stringify(value);
}

/**
 * Append one audit row. Safe to call inside a better-sqlite3 transaction
 * alongside the mutation it describes (SPEC.md 6.1, 8.3).
 */
export function writeAuditEntry(
  db: SqliteDatabase,
  input: WriteAuditEntryInput,
): WrittenAuditEntry {
  const at = input.at ?? utcNowIso();
  const result = db
    .prepare(
      `INSERT INTO AuditLog (
        at, meeting_id, race_id, actor_token_id, actor_role, actor_name,
        action, entity, entity_id, before, after, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      at,
      input.meetingId ?? null,
      input.raceId ?? null,
      input.actor.tokenId ?? null,
      input.actor.role,
      input.actor.name ?? null,
      input.action,
      input.entity,
      input.entityId,
      encodeJsonState(input.before),
      encodeJsonState(input.after),
      input.reason ?? null,
    );

  return { id: Number(result.lastInsertRowid), at };
}
