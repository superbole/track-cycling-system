-- Order in which riders were relegated in a race (SPEC.md 3.2 / 4.5).
-- 1 = relegated first. When several riders are relegated to the same place,
-- the first-relegated rider finishes lowest (decided 1 Jan 2027, #411).

ALTER TABLE StartListEntry ADD COLUMN rel_sequence INTEGER;

-- Backfill existing REL rows in the order they were last updated.
UPDATE StartListEntry
SET rel_sequence = (
  SELECT COUNT(*) FROM StartListEntry o
  WHERE o.race_id = StartListEntry.race_id
    AND o.status = 'REL'
    AND (o.updated_at < StartListEntry.updated_at
         OR (o.updated_at = StartListEntry.updated_at AND o.id <= StartListEntry.id))
)
WHERE status = 'REL';
