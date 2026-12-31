import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  CANONICAL_CATEGORIES,
  CategoriesListResponseSchema,
  EntryOfficialResponseSchema,
  EntryPublicResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  RiderOfficialResponseSchema,
  RiderPublicResponseSchema,
  VersionConflictResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  createSystemAdminSession,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { meetingDatesFromNow } from "../test/meeting-dates.js";

const PUBLIC_URL = "https://tcs.example.local";
const SYNTHETIC_CSA_ID = "TEST-0099";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function openTestDb(): Promise<{
  db: SqliteDatabase;
  sessionSecret: string;
  paths: ReturnType<typeof resolveDataPaths>;
}> {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-entries-http-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "entries-test-secret",
    },
  });
  return { db, sessionSecret: "entries-test-secret", paths };
}

function cookieHeader(sessionId: string, secret: string): string {
  return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(sessionId, secret)}`;
}

async function buildTestApp(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
) {
  const keys = loadQrSigningKey(paths);
  return buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret }),
    sessionSecret,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
  });
}

async function officialCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: Array<"race_secretary" | "judge" | "live_screen" | "pc" | "race_director">,
  personName: string,
): Promise<string> {
  const keys = loadQrSigningKey(paths);
  const official = createOfficialWithRoles(db, {
    meetingId,
    personName,
    roles,
  });
  const token = await issueQrToken(db, keys.privateKey, {
    officialId: official.id,
    publicUrl: PUBLIC_URL,
    actor: { role: "system_admin" },
  });
  const session = createOfficialSession(db, {
    tokenId: token.id,
    expiresAt: token.expiresAt,
  });
  return cookieHeader(session.id, sessionSecret);
}

function sampleEntry(overrides: Record<string, unknown> = {}) {
  return {
    raceNumber: "11",
    firstName: "Alex",
    lastName: "Sample",
    gender: "M",
    categoryId: "elite-men",
    provinceOrClub: "Sample Club",
    csaId: SYNTHETIC_CSA_ID,
    events: ["points", "scratch", "1500m"],
    ...overrides,
  };
}

describe("V0.2 categories, riders and entries", () => {
  it("seeds canonical categories including U23 parent links", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Seed Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/categories",
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      const body = CategoriesListResponseSchema.parse(response.json());
      expect(body.categories).toHaveLength(CANONICAL_CATEGORIES.length);
      expect(body.categories.find((category) => category.id === "u23-men")).toMatchObject({
        parentCategoryId: "elite-men",
        isSubClassification: true,
      });
      expect(body.categories.find((category) => category.id === "u23-women")).toMatchObject({
        parentCategoryId: "elite-women",
        isSubClassification: true,
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects POST entries with gender X", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Gender Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "gender-x" },
        payload: sampleEntry({ gender: "X", csaId: null }),
      });
      expect(created.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(created.json()).error.code).toBe(
        "entry_gender_not_supported",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects PATCH entries with gender X via shared schema (#245)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Gender PATCH Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "entry-m" },
        payload: sampleEntry({ gender: "M", csaId: null }),
      });
      expect(created.statusCode).toBe(201);
      const entry = EntryOfficialResponseSchema.parse(created.json());
      const patched = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "gender-x-patch",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { gender: "X", version: entry.version },
      });
      expect(patched.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(patched.json()).error.code).toBe(
        "entry_gender_not_supported",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects invalid Idempotency-Key on entry POST and PATCH (#136)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Bad key meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const badCreate = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "has space" },
        payload: sampleEntry({ csaId: null }),
      });
      expect(badCreate.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(badCreate.json()).error.code).toBe("bad_request");

      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "entry-valid" },
        payload: sampleEntry({ raceNumber: "77", csaId: null }),
      });
      const entry = EntryOfficialResponseSchema.parse(created.json());
      const badPatch = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "has space",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { firstName: "Patched", version: entry.version },
      });
      expect(badPatch.statusCode).toBe(400);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("requires Idempotency-Key on entry create, entry PATCH and rider PATCH, and replays a repeated key (#251)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Required key meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const entriesUrl = `/api/v1/meetings/${meeting.id}/entries`;
      const countEntries = () =>
        (db.prepare(`SELECT COUNT(*) AS n FROM Entry`).get() as { n: number }).n;

      // Create: missing key → 400, nothing written.
      const missingCreate = await app.inject({
        method: "POST",
        url: entriesUrl,
        headers: { cookie },
        payload: sampleEntry({ raceNumber: "81", csaId: null }),
      });
      expect(missingCreate.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(missingCreate.json()).error.code).toBe(
        "idempotency_key_required",
      );
      expect(countEntries()).toBe(0);

      // Create: same key twice → original response replayed, one row.
      const createRequest = {
        method: "POST" as const,
        url: entriesUrl,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "req-key-create" },
        payload: sampleEntry({ raceNumber: "81", csaId: null }),
      };
      const first = await app.inject(createRequest);
      expect(first.statusCode).toBe(201);
      const replay = await app.inject(createRequest);
      expect(replay.statusCode).toBe(201);
      expect(replay.json()).toEqual(first.json());
      expect(countEntries()).toBe(1);
      const entry = EntryOfficialResponseSchema.parse(first.json());

      // Entry PATCH: missing key → 400.
      const missingPatch = await app.inject({
        method: "PATCH",
        url: `${entriesUrl}/${entry.id}`,
        headers: { cookie, [IF_MATCH_HEADER]: String(entry.version) },
        payload: { firstName: "Nope" },
      });
      expect(missingPatch.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(missingPatch.json()).error.code).toBe(
        "idempotency_key_required",
      );

      // Entry PATCH: replayed key returns the original result, not a 409.
      const patchRequest = {
        method: "PATCH" as const,
        url: `${entriesUrl}/${entry.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "req-key-patch",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { firstName: "Patched" },
      };
      const patched = await app.inject(patchRequest);
      expect(patched.statusCode).toBe(200);
      const patchReplay = await app.inject(patchRequest);
      expect(patchReplay.statusCode).toBe(200);
      expect(patchReplay.json()).toEqual(patched.json());

      // Rider PATCH: missing key → 400.
      const missingRider = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/riders/${entry.riderId}`,
        headers: { cookie, [IF_MATCH_HEADER]: "1" },
        payload: { firstName: "Nope" },
      });
      expect(missingRider.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(missingRider.json()).error.code).toBe(
        "idempotency_key_required",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("hides U23 categories on provincial meetings and rejects U23 entries", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Provincial Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 333.33,
        level: "provincial",
        province: "Test Province A",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/categories`,
        headers: { cookie },
      });
      expect(listed.statusCode).toBe(200);
      const categories = CategoriesListResponseSchema.parse(listed.json()).categories;
      expect(categories.some((category) => category.isSubClassification)).toBe(false);

      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "u23-prov" },
        payload: sampleEntry({ categoryId: "u23-men", csaId: null }),
      });
      expect(created.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(created.json()).error.code).toBe("u23_national_only");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("creates and reads riders and entries, keeping CSA ID off live-screen responses", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Entries Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const secretary = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const live = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["live_screen"],
        "Live Screen",
      );

      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie: secretary, [IDEMPOTENCY_KEY_HEADER]: "create-1" },
        payload: sampleEntry(),
      });
      expect(created.statusCode).toBe(201);
      const officialEntry = EntryOfficialResponseSchema.parse(created.json());
      expect(officialEntry.csaId).toBe(SYNTHETIC_CSA_ID);
      expect(officialEntry.version).toBe(0);

      const officialRead = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries/${officialEntry.id}`,
        headers: { cookie: secretary },
      });
      expect(EntryOfficialResponseSchema.parse(officialRead.json()).csaId).toBe(SYNTHETIC_CSA_ID);

      const publicRead = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries/${officialEntry.id}`,
        headers: { cookie: live },
      });
      expect(publicRead.statusCode).toBe(200);
      const publicEntry = EntryPublicResponseSchema.parse(publicRead.json());
      expect(publicEntry).not.toHaveProperty("csaId");
      expect(JSON.stringify(publicRead.json())).not.toContain(SYNTHETIC_CSA_ID);

      const publicRider = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/riders/${officialEntry.riderId}`,
        headers: { cookie: live },
      });
      expect(RiderPublicResponseSchema.parse(publicRider.json())).not.toHaveProperty("csaId");
      expect(JSON.stringify(publicRider.json())).not.toContain(SYNTHETIC_CSA_ID);

      const officialRider = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/riders/${officialEntry.riderId}`,
        headers: { cookie: secretary },
      });
      expect(RiderOfficialResponseSchema.parse(officialRider.json()).csaId).toBe(SYNTHETIC_CSA_ID);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects a duplicate race number in the same meeting with a typed 409", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Race Number Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 457,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "rn-1" },
        payload: sampleEntry({ csaId: "TEST-0001" }),
      });
      expect(first.statusCode).toBe(201);

      const duplicate = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "rn-2" },
        payload: sampleEntry({
          firstName: "Sam",
          lastName: "Other",
          csaId: "TEST-0002",
        }),
      });
      expect(duplicate.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(duplicate.json()).error.code).toBe("race_number_taken");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("treats race numbers differing only by leading zeroes as the same (#289)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Leading Zero Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 457,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "lz-1" },
        payload: sampleEntry({ raceNumber: "1", csaId: "TEST-0001" }),
      });
      expect(first.statusCode).toBe(201);
      const duplicate = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "lz-2" },
        payload: sampleEntry({
          raceNumber: "01",
          firstName: "Sam",
          lastName: "Other",
          csaId: "TEST-0002",
        }),
      });
      expect(duplicate.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(duplicate.json()).error.code).toBe("race_number_taken");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows the same race number in a different meeting", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meetingA = createMeeting(db, {
        name: "Meeting A",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const meetingB = createMeeting(db, {
        name: "Meeting B",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome B",
        trackLengthM: 250,
        level: "national",
      });
      const cookieA = await officialCookie(
        db,
        paths,
        sessionSecret,
        meetingA.id,
        ["race_secretary"],
        "Secretary A",
      );
      const cookieB = await officialCookie(
        db,
        paths,
        sessionSecret,
        meetingB.id,
        ["race_secretary"],
        "Secretary B",
      );
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/entries`,
        headers: { cookie: cookieA, [IDEMPOTENCY_KEY_HEADER]: "meet-a" },
        payload: sampleEntry({ csaId: null }),
      });
      const second = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingB.id}/entries`,
        headers: { cookie: cookieB, [IDEMPOTENCY_KEY_HEADER]: "meet-b" },
        payload: sampleEntry({ csaId: null, firstName: "Sam", lastName: "Other" }),
      });
      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 for judges writing entries and for cross-meeting access", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meetingA = createMeeting(db, {
        name: "Meeting A",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const meetingB = createMeeting(db, {
        name: "Meeting B",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome B",
        trackLengthM: 250,
        level: "national",
      });
      const judge = await officialCookie(
        db,
        paths,
        sessionSecret,
        meetingA.id,
        ["judge"],
        "Synthetic Judge",
      );
      const secretaryB = await officialCookie(
        db,
        paths,
        sessionSecret,
        meetingB.id,
        ["race_secretary"],
        "Secretary B",
      );

      const judgeWrite = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/entries`,
        headers: { cookie: judge, [IDEMPOTENCY_KEY_HEADER]: "judge-write" },
        payload: sampleEntry({ csaId: null }),
      });
      expect(judgeWrite.statusCode).toBe(403);

      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingB.id}/entries`,
        headers: { cookie: secretaryB, [IDEMPOTENCY_KEY_HEADER]: "b-create" },
        payload: sampleEntry({ csaId: null }),
      });
      expect(created.statusCode).toBe(201);

      const crossRead = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meetingB.id}/entries`,
        headers: { cookie: judge },
      });
      expect(crossRead.statusCode).toBe(403);
      expect(ApiErrorResponseSchema.parse(crossRead.json()).error.code).toBe("forbidden");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 with current riderVersion when rider fields race on entry PATCH", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Rider Version Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "rider-version-create" },
        payload: sampleEntry({ csaId: null, firstName: "Alex", lastName: "Sample" }),
      });
      expect(created.statusCode).toBe(201);
      const entry = EntryOfficialResponseSchema.parse(created.json());
      expect(entry.riderVersion).toBe(0);

      db.prepare(`UPDATE Rider SET first_name = ?, version = version + 1 WHERE id = ?`).run(
        "Updated",
        entry.riderId,
      );

      const conflict = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "rider-version-patch",
          [IF_MATCH_HEADER]: String(entry.version),
        },
        payload: { firstName: "Should Not Apply", riderVersion: entry.riderVersion },
      });
      expect(conflict.statusCode).toBe(409);
      const body = VersionConflictResponseSchema.parse(conflict.json());
      expect(body.error.code).toBe("version_conflict");
      const current = EntryOfficialResponseSchema.parse(body.current);
      expect(current.firstName).toBe("Updated");
      expect(current.riderVersion).toBe(1);
      expect(current.version).toBe(entry.version);

      const riderRow = db
        .prepare(`SELECT first_name AS firstName, version FROM Rider WHERE id = ?`)
        .get(entry.riderId) as { firstName: string; version: number };
      expect(riderRow).toEqual({ firstName: "Updated", version: 1 });
      const entryRow = db.prepare(`SELECT version FROM Entry WHERE id = ?`).get(entry.id) as {
        version: number;
      };
      expect(entryRow.version).toBe(entry.version);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replays a successful entry create and returns 409 on a stale entry version", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Safe Entry Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "idem-create" },
        payload: sampleEntry({ csaId: null }),
      });
      expect(created.statusCode).toBe(201);
      const entry = EntryOfficialResponseSchema.parse(created.json());

      const replay = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "idem-create" },
        payload: sampleEntry({ csaId: null }),
      });
      expect(replay.statusCode).toBe(201);
      expect(replay.json()).toEqual(created.json());

      const patched = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "idem-patch",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { provinceOrClub: "Updated Club" },
      });
      expect(patched.statusCode).toBe(200);
      expect(EntryOfficialResponseSchema.parse(patched.json()).version).toBe(1);

      const stale = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/entries/${entry.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "idem-stale",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { provinceOrClub: "Stale Club" },
      });
      expect(stale.statusCode).toBe(409);
      const conflict = VersionConflictResponseSchema.parse(stale.json());
      expect(conflict.error.code).toBe("version_conflict");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("updates a rider with optimistic locking and rejects a 13-digit CSA ID", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Rider Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(
        db,
        paths,
        sessionSecret,
        meeting.id,
        ["race_secretary"],
        "Synthetic Secretary",
      );
      const created = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "rider-create" },
        payload: sampleEntry({ csaId: null }),
      });
      const entry = EntryOfficialResponseSchema.parse(created.json());

      const badId = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/riders/${entry.riderId}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "bad-csa",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { csaId: "1234567890123" }, // pii-allow: not-an-sa-id
      });
      expect(badId.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(badId.json()).error.code).toBe("bad_request");

      const patched = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/riders/${entry.riderId}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "rider-patch",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { csaId: SYNTHETIC_CSA_ID },
      });
      expect(patched.statusCode).toBe(200);
      expect(RiderOfficialResponseSchema.parse(patched.json())).toMatchObject({
        csaId: SYNTHETIC_CSA_ID,
        version: 1,
      });

      const stale = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}/riders/${entry.riderId}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "rider-stale",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { lastName: "Changed" },
      });
      expect(stale.statusCode).toBe(409);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects invalid meeting track length and level on edit", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Track Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const admin = createSystemAdminSession(db);
      const cookie = cookieHeader(admin.id, sessionSecret);

      const badLength = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "bad-track",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { trackLengthM: 400 },
      });
      expect(badLength.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(badLength.json()).error.code).toBe("bad_request");

      const badLevel = await app.inject({
        method: "PATCH",
        url: `/api/v1/meetings/${meeting.id}`,
        headers: {
          cookie,
          [IDEMPOTENCY_KEY_HEADER]: "bad-level",
          [IF_MATCH_HEADER]: "0",
        },
        payload: { level: "international" },
      });
      expect(badLevel.statusCode).toBe(400);
    } finally {
      await app.close();
      db.close();
    }
  });
});
