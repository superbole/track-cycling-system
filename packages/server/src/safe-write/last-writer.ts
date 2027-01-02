import { ROLES, changedByText, type Role } from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";

/** Role that last changed a resource, read from the audit log; null when it is not known. */
export function lastWriterRole(db: SqliteDatabase, entity: string, entityId: string): Role | null {
  const row = db
    .prepare(
      `SELECT actor_role AS role FROM AuditLog WHERE entity = ? AND entity_id = ? ORDER BY id DESC LIMIT 1`,
    )
    .get(entity, entityId) as { role: string } | undefined;
  return ROLES.find((role) => role === row?.role) ?? null;
}

/**
 * 409 message naming the role that last changed a resource (SPEC.md 6.4). Falls back to the
 * generic wording when nothing was audited yet.
 */
export function changedByMessage(
  db: SqliteDatabase,
  entity: string,
  entityId: string,
): () => string {
  return () => changedByText(lastWriterRole(db, entity, entityId));
}
