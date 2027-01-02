import {
  SETUP_BUNDLE_FORMAT_VERSION,
  SETUP_BUNDLE_IMPORTABLE_RACE_STATUSES,
  SETUP_BUNDLE_SECTIONS,
  SetupBundleCategorySchema,
  SetupBundleEntrySchema,
  SetupBundleMeetingSchema,
  SetupBundleOfficialSchema,
  SetupBundleRaceSchema,
  SetupBundleRecordMappingSchema,
  SetupBundleRecordSchema,
  SetupBundleRiderSchema,
  SetupBundleStartListEntrySchema,
  checkBrandContrast,
  type SetupBundle,
  type SetupBundleImportResponse,
  type SetupBundleSection,
  type SetupBundleSectionChanges,
} from "@tcs/shared";
import { validateImageUpload } from "../branding/image.js";
import { exportBranding, replaceBranding } from "../branding/store.js";
import type { z } from "zod";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";

export type SetupBundleErrorCode =
  "not_found" | "import_refused_race_started" | "invalid_bundle" | "forbidden_meeting";

export class SetupBundleError extends Error {
  constructor(
    readonly code: SetupBundleErrorCode,
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
    this.name = "SetupBundleError";
  }
}

type Rows = Omit<SetupBundle, "formatVersion" | "exportedAt">;
type Row = Record<string, unknown>;

const IMPORTABLE = new Set<string>(SETUP_BUNDLE_IMPORTABLE_RACE_STATUSES);

function parseRows<S extends z.ZodType>(schema: S, rows: unknown[]): z.infer<S>[] {
  return rows.map((row) => schema.parse(row));
}

/** Read everything the bundle carries for one meeting, using the bundle row schemas. */
function loadRows(db: SqliteDatabase, meetingId: string): Rows | null {
  const meeting = db.prepare("SELECT * FROM Meeting WHERE id = ?").get(meetingId);
  if (!meeting) {
    return null;
  }
  const all = (sql: string): unknown[] => db.prepare(sql).all(meetingId);

  const officialRows = all("SELECT * FROM Official WHERE meeting_id = ? ORDER BY id") as Row[];
  const assignments = db.prepare(
    "SELECT * FROM OfficialAssignment WHERE official_id = ? ORDER BY id",
  );
  const officials = officialRows.map((o) => ({
    ...o,
    assignments: assignments.all(o.id as string),
  }));

  return {
    meeting: SetupBundleMeetingSchema.parse(meeting),
    categories: parseRows(
      SetupBundleCategorySchema,
      db.prepare("SELECT * FROM Category ORDER BY id").all(),
    ),
    officials: officials.map((o) => SetupBundleOfficialSchema.parse(o)),
    riders: parseRows(
      SetupBundleRiderSchema,
      all(
        `SELECT * FROM Rider WHERE id IN (SELECT rider_id FROM Entry WHERE meeting_id = ?) ORDER BY id`,
      ),
    ),
    entries: parseRows(
      SetupBundleEntrySchema,
      all("SELECT * FROM Entry WHERE meeting_id = ? ORDER BY id"),
    ),
    races: parseRows(
      SetupBundleRaceSchema,
      all("SELECT * FROM Race WHERE meeting_id = ? ORDER BY id"),
    ),
    startListEntries: parseRows(
      SetupBundleStartListEntrySchema,
      all(
        `SELECT * FROM StartListEntry WHERE race_id IN (SELECT id FROM Race WHERE meeting_id = ?) ORDER BY id`,
      ),
    ),
    records: parseRows(
      SetupBundleRecordSchema,
      all("SELECT * FROM Record WHERE meeting_id = ? ORDER BY id"),
    ),
    recordCategoryMappings: parseRows(
      SetupBundleRecordMappingSchema,
      all("SELECT * FROM MeetingCategoryRecordMapping WHERE meeting_id = ? ORDER BY category_id"),
    ),
    branding: exportBranding(db, meetingId),
  };
}

export function exportSetupBundle(db: SqliteDatabase, meetingId: string): SetupBundle {
  const rows = loadRows(db, meetingId);
  if (!rows) {
    throw new SetupBundleError("not_found", 404, "Meeting not found");
  }
  return {
    formatVersion: SETUP_BUNDLE_FORMAT_VERSION,
    exportedAt: utcNowIso(),
    ...rows,
  };
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Row).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}

function diffRows(
  incoming: Row[],
  existing: Row[],
  key: string,
  ignore: readonly string[] = [],
  countRemoved = true,
): SetupBundleSectionChanges {
  const strip = (r: Row): Row => {
    const copy = { ...r };
    for (const k of ignore) {
      delete copy[k];
    }
    return copy;
  };
  const local = new Map(existing.map((r) => [r[key] as string, strip(r)]));
  const seen = new Set<string>();
  const out = { added: 0, changed: 0, removed: 0, unchanged: 0 };
  for (const row of incoming) {
    const id = row[key] as string;
    seen.add(id);
    const current = local.get(id);
    if (!current) {
      out.added += 1;
    } else if (stable(current) === stable(strip(row))) {
      out.unchanged += 1;
    } else {
      out.changed += 1;
    }
  }
  if (countRemoved) {
    for (const id of local.keys()) {
      if (!seen.has(id)) {
        out.removed += 1;
      }
    }
  }
  return out;
}

function computeChanges(
  bundle: SetupBundle,
  local: Rows | null,
): SetupBundleImportResponse["changes"] {
  const empty: Rows = {
    meeting: bundle.meeting,
    categories: [],
    officials: [],
    riders: [],
    entries: [],
    races: [],
    startListEntries: [],
    records: [],
    recordCategoryMappings: [],
    branding: null,
  };
  const base = local ?? empty;
  const meetingChange: SetupBundleSectionChanges = local
    ? diffRows([bundle.meeting], [local.meeting], "id", ["version"])
    : { added: 1, changed: 0, removed: 0, unchanged: 0 };
  return {
    meeting: meetingChange,
    // Categories, riders and officials are never deleted by an import.
    categories: diffRows(bundle.categories, base.categories, "id", [], false),
    officials: diffRows(bundle.officials, base.officials, "id", [], false),
    riders: diffRows(bundle.riders, base.riders, "id", [], false),
    entries: diffRows(bundle.entries, base.entries, "id"),
    races: diffRows(bundle.races, base.races, "id"),
    startListEntries: diffRows(bundle.startListEntries, base.startListEntries, "id"),
    records: diffRows(bundle.records, base.records, "id"),
    recordCategoryMappings: diffRows(
      bundle.recordCategoryMappings,
      base.recordCategoryMappings,
      "category_id",
    ),
    // One row for all branding; a bundle without branding changes nothing.
    branding: diffRows(
      bundle.branding ? [{ id: "branding", ...bundle.branding }] : [],
      base.branding ? [{ id: "branding", ...base.branding }] : [],
      "id",
      [],
      false,
    ),
  };
}

/** The same checks as an upload, so a bundle cannot bring in what the branding screen refuses. */
function assertBranding(db: SqliteDatabase, bundle: SetupBundle): void {
  const branding = bundle.branding;
  if (!branding) {
    return;
  }
  const bad = (message: string): never => {
    throw new SetupBundleError("invalid_bundle", 400, `Branding: ${message}`);
  };
  if (branding.primary_colour && branding.accent_colour) {
    const contrast = checkBrandContrast(branding.primary_colour, branding.accent_colour);
    if (!contrast.ok) bad(contrast.message);
  }
  const images = [
    ...(branding.logo ? [{ name: "logo", image: branding.logo }] : []),
    ...branding.sponsors,
  ];
  for (const { name, image } of images) {
    const check = validateImageUpload(Buffer.from(image.dataBase64, "base64"));
    if (!check.ok) {
      bad(`${name}: ${check.message}`);
    } else if (check.mime !== image.mime) {
      bad(`${name}: the image is not ${image.mime}`);
    }
  }
  const owner = db.prepare("SELECT 1 FROM MeetingSponsor WHERE id = ? AND meeting_id <> ?");
  const ids = branding.sponsors.map((s) => s.id);
  if (new Set(ids).size !== ids.length || ids.some((id) => owner.get(id, bundle.meeting.id))) {
    bad("a sponsor id is used twice");
  }
}

function assertConsistent(db: SqliteDatabase, bundle: SetupBundle): void {
  const bad = (message: string): never => {
    throw new SetupBundleError("invalid_bundle", 400, message);
  };
  const riderIds = new Set(bundle.riders.map((r) => r.id));
  const raceIds = new Set(bundle.races.map((r) => r.id));
  const entryIds = new Set(bundle.entries.map((e) => e.id));
  const localCategories = new Set(
    (db.prepare("SELECT id FROM Category").all() as { id: string }[]).map((c) => c.id),
  );
  const categoryIds = new Set([...localCategories, ...bundle.categories.map((c) => c.id)]);

  for (const e of bundle.entries) {
    if (!riderIds.has(e.rider_id)) bad(`Entry ${e.id} references a rider not in the bundle`);
    if (!categoryIds.has(e.category_id)) bad(`Entry ${e.id} references an unknown category`);
  }
  for (const s of bundle.startListEntries) {
    if (!raceIds.has(s.race_id)) bad(`Start list row ${s.id} references a race not in the bundle`);
    if (!entryIds.has(s.entry_id))
      bad(`Start list row ${s.id} references an entry not in the bundle`);
  }
  for (const c of bundle.categories) {
    if (c.parent_category_id && !categoryIds.has(c.parent_category_id)) {
      bad(`Category ${c.id} references an unknown parent category`);
    }
  }
  for (const m of bundle.recordCategoryMappings) {
    if (!categoryIds.has(m.category_id)) bad(`Record mapping references an unknown category`);
  }
  const csaOwner = db.prepare("SELECT id FROM Rider WHERE csa_id = ? AND id <> ?");
  for (const r of bundle.riders) {
    if (r.csa_id && csaOwner.get(r.csa_id, r.id)) {
      bad(`Rider ${r.id} has a CSA ID already used by a different rider on this device`);
    }
  }
  const unique = (values: string[], what: string): void => {
    if (new Set(values).size !== values.length) bad(`Bundle has duplicate ${what}`);
  };
  unique(
    bundle.entries.map((e) => e.race_number),
    "race numbers",
  );
  unique(
    bundle.entries.map((e) => e.rider_id),
    "entries for one rider",
  );
  unique(
    bundle.races.map((r) => String(r.event_no)),
    "event numbers",
  );
  unique(
    bundle.startListEntries.map((s) => `${s.race_id}/${s.entry_id}`),
    "start list rows",
  );
  unique(
    bundle.startListEntries.map((s) => `${s.race_id}/${s.start_position}`),
    "start positions",
  );
}

function assertNotStarted(db: SqliteDatabase, bundle: SetupBundle): void {
  const started = db
    .prepare("SELECT status FROM Race WHERE meeting_id = ?")
    .all(bundle.meeting.id) as { status: string }[];
  if (started.some((r) => !IMPORTABLE.has(r.status))) {
    throw new SetupBundleError(
      "import_refused_race_started",
      409,
      "Import refused: a race in this meeting has already gone past start_list on this device",
    );
  }
  if (bundle.races.some((r) => !IMPORTABLE.has(r.status))) {
    throw new SetupBundleError(
      "import_refused_race_started",
      409,
      "Import refused: the bundle contains a race that has gone past start_list",
    );
  }
}

function insertRow(db: SqliteDatabase, table: string, row: Row, extra: Row = {}): void {
  const data = { ...row, ...extra };
  const cols = Object.keys(data);
  db.prepare(
    `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
  ).run(...cols.map((c) => data[c]));
}

function upsertRow(db: SqliteDatabase, table: string, row: Row, extra: Row = {}): void {
  const data = { ...row, ...extra };
  const cols = Object.keys(data);
  const updates = cols.filter((c) => c !== "id" && c !== "created_at");
  db.prepare(
    `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})
     ON CONFLICT(id) DO UPDATE SET ${updates.map((c) => `${c} = excluded.${c}`).join(", ")}`,
  ).run(...cols.map((c) => data[c]));
}

/**
 * Preview (`apply: false`) or apply a setup bundle (SPEC.md 2.6).
 * Never touches tokens, sessions, signing keys or the audit log. Categories,
 * riders and officials are added or updated but never deleted; entries, races,
 * start lists and records for the meeting are replaced with the bundle's.
 */
export function importSetupBundle(
  db: SqliteDatabase,
  bundle: SetupBundle,
  options: { apply: boolean },
): SetupBundleImportResponse {
  const run = db.transaction((): SetupBundleImportResponse => {
    assertConsistent(db, bundle);
    assertBranding(db, bundle);
    assertNotStarted(db, bundle);
    const local = loadRows(db, bundle.meeting.id);
    const changes = computeChanges(bundle, local);

    const warnings: string[] = [];
    if (local) {
      const keep = local.officials.filter((o) => !bundle.officials.some((b) => b.id === o.id));
      if (keep.length > 0) {
        warnings.push(
          `${keep.length} official(s) on this device are not in the bundle and were left unchanged`,
        );
      }
    }

    if (local?.branding && !bundle.branding) {
      warnings.push("The bundle has no branding; the branding on this device was left unchanged");
    }

    if (options.apply) {
      db.pragma("defer_foreign_keys = ON");
      const id = bundle.meeting.id;
      const meetingRow = {
        ...bundle.meeting,
        version: local ? local.meeting.version + 1 : bundle.meeting.version,
      };
      upsertRow(db, "Meeting", meetingRow);

      for (const c of bundle.categories) upsertRow(db, "Category", c);
      for (const r of bundle.riders) upsertRow(db, "Rider", r);

      for (const o of bundle.officials) {
        const { assignments, ...official } = o;
        upsertRow(db, "Official", official, { meeting_id: id });
        db.prepare("DELETE FROM OfficialAssignment WHERE official_id = ?").run(o.id);
        for (const a of assignments) insertRow(db, "OfficialAssignment", a, { official_id: o.id });
      }

      db.prepare("DELETE FROM Race WHERE meeting_id = ?").run(id); // cascades start lists
      db.prepare("DELETE FROM Entry WHERE meeting_id = ?").run(id);
      db.prepare("DELETE FROM Record WHERE meeting_id = ?").run(id);
      db.prepare("DELETE FROM MeetingCategoryRecordMapping WHERE meeting_id = ?").run(id);

      for (const e of bundle.entries) insertRow(db, "Entry", e, { meeting_id: id });
      for (const r of bundle.races) {
        insertRow(db, "Race", r, { meeting_id: id });
      }
      for (const s of bundle.startListEntries) insertRow(db, "StartListEntry", s);
      for (const r of bundle.records) insertRow(db, "Record", r, { meeting_id: id });
      for (const m of bundle.recordCategoryMappings) {
        insertRow(db, "MeetingCategoryRecordMapping", m, { meeting_id: id });
      }
      if (bundle.branding) replaceBranding(db, id, bundle.branding);
    }

    return {
      dryRun: !options.apply,
      applied: options.apply,
      meetingId: bundle.meeting.id,
      meetingName: bundle.meeting.name,
      meetingExists: local !== null,
      changes,
      warnings,
    };
  });
  return run();
}

export function summariseChanges(
  changes: Record<SetupBundleSection, SetupBundleSectionChanges>,
): Record<string, string> {
  return Object.fromEntries(
    SETUP_BUNDLE_SECTIONS.map((s) => {
      const c = changes[s];
      return [s, `+${c.added} ~${c.changed} -${c.removed}`];
    }),
  );
}
