-- Speed 24-hour IdempotencyKey purge (SPEC.md 3.2 / issue #31).
CREATE INDEX IF NOT EXISTS idx_idempotency_key_created_at ON IdempotencyKey (created_at);
