-- Append-only enforcement for AuditLog (SPEC.md 8.3).
-- Application code must not UPDATE or DELETE rows; these triggers block it
-- at the database layer. A full laptop wipe removes the database file itself.

CREATE TRIGGER audit_log_no_update
BEFORE UPDATE ON AuditLog
BEGIN
  SELECT RAISE(ABORT, 'AuditLog is append-only: UPDATE is forbidden');
END;

CREATE TRIGGER audit_log_no_delete
BEFORE DELETE ON AuditLog
BEGIN
  SELECT RAISE(ABORT, 'AuditLog is append-only: DELETE is forbidden');
END;

CREATE INDEX IF NOT EXISTS idx_audit_log_action ON AuditLog (action);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON AuditLog (entity, entity_id);
