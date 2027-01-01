import type { SqliteDatabase } from "../db/open.js";

const ROLE_LABELS: Record<string, string> = {
  race_secretary: "Race Secretary",
  judge: "Judge",
  judge_referee: "Judge Referee",
  pc: "President of Commissaires",
  race_director: "Race Director",
  system_admin: "System Admin",
};

const FALLBACK = "This was changed by another official; reload and check";

/**
 * 409 message naming the role that last changed a resource (SPEC.md 6.4), read from the
 * audit log. Falls back to the generic wording when nothing was audited yet.
 */
export function changedByMessage(
  db: SqliteDatabase,
  entity: string,
  entityId: string,
): () => string {
  return () => {
    const row = db
      .prepare(
        `SELECT actor_role AS role FROM AuditLog WHERE entity = ? AND entity_id = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(entity, entityId) as { role: string } | undefined;
    const label = row ? ROLE_LABELS[row.role] : undefined;
    return label ? `This was changed by ${label}; reload and check` : FALLBACK;
  };
}
