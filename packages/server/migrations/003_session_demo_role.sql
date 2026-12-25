-- Demo-mode role overlay on System Admin sessions (SPEC.md 5.5).
-- Null for normal sessions; official role name when System Admin is demo-switching.
ALTER TABLE Session ADD COLUMN demo_role TEXT;
