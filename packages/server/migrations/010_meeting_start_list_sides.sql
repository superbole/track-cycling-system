-- Meeting option: split start lists into rail and blue band (SPEC.md 3.2).

ALTER TABLE Meeting ADD COLUMN start_list_use_rail_sides INTEGER NOT NULL DEFAULT 0;
