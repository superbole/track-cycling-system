import { z } from "zod";
import {
  BRANDING_IMAGE_MAX_BYTES,
  BRANDING_IMAGE_TYPES,
  BRANDING_MAX_SPONSORS,
  HexColourSchema,
} from "./branding.js";
import { UuidSchema } from "./common.js";

/**
 * Setup bundle (SPEC.md 2.6, 6.2): a meeting prepared in the cloud, moved once
 * to the race laptop. Rows keep their database column names.
 *
 * Never included: QR tokens, sessions, signing keys, idempotency keys, the
 * audit log, race results.
 */
export const SETUP_BUNDLE_FORMAT_VERSION = 1 as const;

/** Race statuses at or before `start_list`; import is refused beyond these. */
export const SETUP_BUNDLE_IMPORTABLE_RACE_STATUSES = ["scheduled", "start_list"] as const;

const Text = z.string().min(1).max(500);
const OptText = z.string().max(500).nullable();
const Iso = z.string().min(1).max(40);
const Bool01 = z.union([z.literal(0), z.literal(1)]);
const Gender = z.enum(["M", "W", "X"]);
const RecordGender = z.enum(["M", "W"]);
const Version = z.number().int().nonnegative();
const Id = z.string().min(1).max(100);
const Role = z.enum([
  "race_secretary",
  "judge",
  "judge_referee",
  "pc",
  "race_director",
  "live_screen",
]);
const RiderStatus = z.enum(["DNS", "DNF", "DSQ", "WBC", "REL", "WD", "DNQ"]);

export const SetupBundleMeetingSchema = z.object({
  id: Id,
  name: Text,
  start_date: Text,
  end_date: Text,
  venue: Text,
  track_length_m: z.number().positive(),
  level: z.enum(["national", "provincial"]),
  province: OptText,
  published_at: Iso.nullable(),
  closed_at: Iso.nullable(),
  records_locked_at: Iso.nullable(),
  start_list_use_rail_sides: Bool01,
  records_mapping_version: Version,
  version: Version,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleCategorySchema = z.object({
  id: Id,
  name: Text,
  gender: Gender,
  age_band: OptText,
  parent_category_id: Id.nullable(),
  is_sub_classification: Bool01,
  record_category: OptText,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleOfficialSchema = z.object({
  id: Id,
  person_name: OptText,
  created_at: Iso,
  updated_at: Iso,
  assignments: z
    .array(
      z.object({
        id: Id,
        role: Role,
        note: OptText,
        created_at: Iso,
        updated_at: Iso,
      }),
    )
    .max(20),
});

export const SetupBundleRiderSchema = z.object({
  id: Id,
  first_name: Text,
  last_name: Text,
  gender: Gender,
  csa_id: OptText,
  version: Version,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleEntrySchema = z.object({
  id: Id,
  rider_id: Id,
  race_number: Text,
  category_id: Id,
  province_or_club: Text,
  events: z.string().max(2000),
  version: Version,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleRaceSchema = z.object({
  id: Id,
  event_no: z.number().int(),
  day: z.number().int().nullable(),
  discipline: z.enum(["points", "scratch", "1500m"]),
  round: OptText,
  race_group: Text,
  categories: z.string().max(2000),
  distance_value: z.number(),
  distance_unit: z.enum(["m", "km", "laps"]),
  laps: z.number().int(),
  ridden_distance_m: z.number(),
  sprint_interval_laps: z.number().int().nullable(),
  start_time: Iso.nullable(),
  status: z.enum([
    "scheduled",
    "start_list",
    "racing",
    "provisional",
    "official",
    "cancelled",
    "corrected",
  ]),
  cancel_reason: OptText,
  start_list_closed_at: Iso.nullable(),
  version: Version,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleStartListEntrySchema = z.object({
  id: Id,
  race_id: Id,
  entry_id: Id,
  start_position: z.number().int(),
  start_side: z.enum(["rail", "blue_band"]).nullable(),
  status: RiderStatus.nullable(),
  status_note: OptText,
  rel_to_place: z.number().int().nullable(),
  rel_sequence: z.number().int().nullable().optional(),
  wbc_sequence: z.number().int().nullable().optional(),
  version: Version,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleRecordSchema = z.object({
  id: Id,
  scope: z.enum(["national", "provincial"]),
  province: OptText,
  gender: RecordGender,
  record_category: Text,
  discipline: z.literal("1500m"),
  time_ms: z.number().int(),
  holder_name: OptText,
  location: OptText,
  date_set: OptText,
  locked: Bool01,
  source_file: Text,
  created_at: Iso,
  updated_at: Iso,
});

export const SetupBundleRecordMappingSchema = z.object({
  category_id: Id,
  record_category: OptText,
  version: Version,
  created_at: Iso,
  updated_at: Iso,
});

const BundleImageSchema = z.object({
  mime: z.enum(BRANDING_IMAGE_TYPES),
  dataBase64: z.base64().max(Math.ceil(BRANDING_IMAGE_MAX_BYTES / 3) * 4),
});

/** Event name, colours, logo and sponsors in display order (#499). */
export const SetupBundleBrandingSchema = z.object({
  event_name: z.string().min(1).max(120).nullable(),
  primary_colour: HexColourSchema.nullable(),
  accent_colour: HexColourSchema.nullable(),
  logo: BundleImageSchema.nullable(),
  sponsors: z
    .array(z.object({ id: UuidSchema, name: z.string().min(1).max(80), image: BundleImageSchema }))
    .max(BRANDING_MAX_SPONSORS),
});
export type SetupBundleBranding = z.infer<typeof SetupBundleBrandingSchema>;

export const SetupBundleSchema = z.object({
  formatVersion: z.literal(SETUP_BUNDLE_FORMAT_VERSION),
  exportedAt: Iso,
  meeting: SetupBundleMeetingSchema,
  categories: z.array(SetupBundleCategorySchema).max(500),
  officials: z.array(SetupBundleOfficialSchema).max(500),
  riders: z.array(SetupBundleRiderSchema).max(20000),
  entries: z.array(SetupBundleEntrySchema).max(20000),
  races: z.array(SetupBundleRaceSchema).max(2000),
  startListEntries: z.array(SetupBundleStartListEntrySchema).max(100000),
  records: z.array(SetupBundleRecordSchema).max(5000),
  recordCategoryMappings: z.array(SetupBundleRecordMappingSchema).max(500),
  /** Missing in bundles from before #499; null when the meeting has no branding. */
  branding: SetupBundleBrandingSchema.nullish(),
});

export type SetupBundle = z.infer<typeof SetupBundleSchema>;

export const SETUP_BUNDLE_SECTIONS = [
  "meeting",
  "categories",
  "officials",
  "riders",
  "entries",
  "races",
  "startListEntries",
  "records",
  "recordCategoryMappings",
  "branding",
] as const;

export type SetupBundleSection = (typeof SETUP_BUNDLE_SECTIONS)[number];

export const SetupBundleSectionChangesSchema = z.object({
  added: z.number().int().nonnegative(),
  changed: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
});

export type SetupBundleSectionChanges = z.infer<typeof SetupBundleSectionChangesSchema>;

export const SetupBundleImportQuerySchema = z.object({
  dry_run: z.enum(["true", "false", "1", "0"]).optional(),
});

/** POST /api/v1/setup-bundle/import (dry run preview and confirmed import). */
export const SetupBundleImportResponseSchema = z.object({
  dryRun: z.boolean(),
  applied: z.boolean(),
  meetingId: z.string(),
  meetingName: z.string(),
  /** False on first setup (meeting not yet on this device). */
  meetingExists: z.boolean(),
  changes: z.object(
    Object.fromEntries(SETUP_BUNDLE_SECTIONS.map((s) => [s, SetupBundleSectionChangesSchema])) as {
      [K in SetupBundleSection]: typeof SetupBundleSectionChangesSchema;
    },
  ),
  warnings: z.array(z.string()),
});

export type SetupBundleImportResponse = z.infer<typeof SetupBundleImportResponseSchema>;
