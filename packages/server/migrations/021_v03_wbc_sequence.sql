-- Order in which riders were withdrawn before classification (WBC) in a race
-- (SPEC.md 3.2 / 4.5). 1 = withdrawn first, who is placed lowest (V1 default, #18).

ALTER TABLE StartListEntry ADD COLUMN wbc_sequence INTEGER;

-- Backfill existing WBC rows in the order they were last updated.
UPDATE StartListEntry
SET wbc_sequence = (
  SELECT COUNT(*) FROM StartListEntry o
  WHERE o.race_id = StartListEntry.race_id
    AND o.status = 'WBC'
    AND (o.updated_at < StartListEntry.updated_at
         OR (o.updated_at = StartListEntry.updated_at AND o.id <= StartListEntry.id))
)
WHERE status = 'WBC';
