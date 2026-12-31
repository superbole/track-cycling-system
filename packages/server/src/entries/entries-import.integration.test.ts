import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Role } from "@tcs/shared";
import {
  ApiErrorResponseSchema,
  ENTRIES_IMPORT_BODY_LIMIT_BYTES,
  ENTRIES_IMPORT_MAX_ROWS,
  EntriesImportCommitResponseSchema,
  EntriesImportDryRunResponseSchema,
  EntriesListResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
import { parseMeetingEntriesCsv } from "./import.js";
import { createEntry } from "./store.js";
import { buildApp } from "../app.js";
import {
  SESSION_COOKIE_NAME,
  createMeeting,
  createOfficialSession,
  createOfficialWithRoles,
  createResolveAuth,
  issueQrToken,
  loadQrSigningKey,
  signSessionCookieValue,
} from "../auth/index.js";
import { initDatabase, resolveDataPaths, type SqliteDatabase } from "../db/index.js";
import { meetingDatesFromNow } from "../test/meeting-dates.js";

const PUBLIC_URL = "https://tcs.example.local";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const sampleCsv = () => readFileSync(path.join(repoRoot, "docs/sample-entries.csv"), "utf8");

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
  const root = mkdtempSync(path.join(tmpdir(), "tcs-entries-import-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "entries-import-test-secret",
    },
  });
  return { db, sessionSecret: "entries-import-test-secret", paths };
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
  roles: Role[],
  personName = "Synthetic Official",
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

async function raceSecretaryCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
): Promise<string> {
  return officialCookie(
    db,
    paths,
    sessionSecret,
    meetingId,
    ["race_secretary"],
    "Synthetic Secretary",
  );
}

describe("entries CSV import", () => {
  it("serves sample.csv and imports docs/sample-entries.csv with dry run then commit", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "CSV Import Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);

      const sample = await app.inject({
        method: "GET",
        url: "/api/v1/entries/sample.csv",
        headers: { cookie },
      });
      expect(sample.statusCode).toBe(200);
      expect(sample.headers["content-type"]).toContain("text/csv");
      expect(sample.body).toBe(sampleCsv());

      const dryRun = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
        headers: { cookie },
        payload: { csv: sampleCsv() },
      });
      expect(dryRun.statusCode).toBe(200);
      const preview = EntriesImportDryRunResponseSchema.parse(dryRun.json());
      expect(preview.valid).toBe(true);
      expect(preview.rowCount).toBe(13);
      expect(preview.errors).toEqual([]);

      const commit = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "import-sample-1" },
        payload: { csv: sampleCsv() },
      });
      expect(commit.statusCode).toBe(200);
      const commitRaw = commit.json() as Record<string, unknown>;
      expect(EntriesImportCommitResponseSchema.strict().safeParse(commitRaw).success).toBe(true);
      expect(Object.keys(commitRaw).sort()).toEqual(["dryRun", "importedCount"]);
      const result = EntriesImportCommitResponseSchema.parse(commitRaw);
      expect(result.importedCount).toBe(13);

      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie },
      });
      const entries = EntriesListResponseSchema.parse(listed.json()).entries;
      expect(entries).toHaveLength(13);

      const audits = listAuditEntries(db, { action: "entries.import", meetingId: meeting.id });
      expect(audits.total).toBe(1);
      expect(audits.entries[0]?.actorRole).toBe("race_secretary");
      expect(audits.entries[0]?.actorTokenId).toBeTruthy();
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replays a successful commit when the same Idempotency-Key is retried", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Idempotent Import Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const idempotencyKey = "import-replay-1";
      const payload = { csv: sampleCsv() };

      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
        payload,
      });
      expect(first.statusCode).toBe(200);
      const firstRaw = first.json() as Record<string, unknown>;
      expect(EntriesImportCommitResponseSchema.strict().safeParse(firstRaw).success).toBe(true);
      expect(Object.keys(firstRaw).sort()).toEqual(["dryRun", "importedCount"]);
      const firstBody = EntriesImportCommitResponseSchema.parse(firstRaw);
      expect(firstBody.importedCount).toBe(13);

      const replay = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
        payload,
      });
      expect(replay.statusCode).toBe(200);
      const replayRaw = replay.json() as Record<string, unknown>;
      expect(EntriesImportCommitResponseSchema.strict().safeParse(replayRaw).success).toBe(true);
      expect(Object.keys(replayRaw).sort()).toEqual(["dryRun", "importedCount"]);
      expect(EntriesImportCommitResponseSchema.parse(replayRaw)).toEqual(firstBody);

      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie },
      });
      expect(EntriesListResponseSchema.parse(listed.json()).entries).toHaveLength(13);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("reports CSA and rider meeting conflicts on dry run", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "CSV Conflict Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const header =
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";

      createEntry(db, meeting, {
        raceNumber: "50",
        firstName: "Existing",
        lastName: "Rider",
        gender: "M",
        categoryId: "elite-men",
        provinceOrClub: "Club",
        csaId: "CSA-DRY-CONFLICT-1",
        events: ["points"],
      });

      const duplicateCsa =
        header +
        "99,Existing,Rider,M,Elite Men,Club,CSA-DRY-CONFLICT-1,points\n100,Other,Person,M,Elite Men,Club,CSA-DRY-CONFLICT-1,points\n";
      const dupPreview = EntriesImportDryRunResponseSchema.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
            headers: { cookie },
            payload: { csv: duplicateCsa },
          })
        ).json(),
      );
      expect(dupPreview.valid).toBe(false);
      expect(
        dupPreview.errors.some(
          (error) => error.column === "csa_id" && error.message === "Duplicate CSA ID in this file",
        ),
      ).toBe(true);
      expect(
        dupPreview.errors.some(
          (error) =>
            error.column === "csa_id" &&
            error.message === "Rider is already entered in this meeting",
        ),
      ).toBe(true);

      const identityConflict =
        header + "51,Wrong,Identity,M,Elite Men,Club,CSA-DRY-CONFLICT-1,points\n";
      const identityPreview = EntriesImportDryRunResponseSchema.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
            headers: { cookie },
            payload: { csv: identityConflict },
          })
        ).json(),
      );
      expect(identityPreview.valid).toBe(false);
      expect(identityPreview.errors).toContainEqual({
        row: 2,
        column: "csa_id",
        message: "CSA ID is already stored for a different rider identity",
      });
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects commit with the same validation as dry run for import conflicts", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "CSV Commit Conflict Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const header =
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";

      createEntry(db, meeting, {
        raceNumber: "50",
        firstName: "Existing",
        lastName: "Rider",
        gender: "M",
        categoryId: "elite-men",
        provinceOrClub: "Club",
        csaId: "CSA-COMMIT-CONFLICT-1",
        events: ["points"],
      });

      const identityCsv =
        header + "51,Wrong,Identity,M,Elite Men,Club,CSA-COMMIT-CONFLICT-1,points\n";
      const dryRun = EntriesImportDryRunResponseSchema.parse(
        (
          await app.inject({
            method: "POST",
            url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
            headers: { cookie },
            payload: { csv: identityCsv },
          })
        ).json(),
      );
      const expectedRowError = {
        row: 2,
        column: "csa_id",
        message: "CSA ID is already stored for a different rider identity",
      };
      expect(dryRun.valid).toBe(false);
      expect(dryRun.errors).toContainEqual(expectedRowError);

      const parsed = parseMeetingEntriesCsv(db, meeting, identityCsv);
      expect(parsed.errors).toContainEqual(expectedRowError);

      const entryCountBefore = EntriesListResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/meetings/${meeting.id}/entries`,
            headers: { cookie },
          })
        ).json(),
      ).entries.length;

      const commit = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "import-commit-conflict-1" },
        payload: { csv: identityCsv },
      });
      expect(commit.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(commit.json()).error.code).toBe("csv_invalid");

      const entryCountAfter = EntriesListResponseSchema.parse(
        (
          await app.inject({
            method: "GET",
            url: `/api/v1/meetings/${meeting.id}/entries`,
            headers: { cookie },
          })
        ).json(),
      ).entries.length;
      expect(entryCountAfter).toBe(entryCountBefore);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("reports row errors on dry run without writing", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "CSV Errors Meeting",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const header =
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
      const badRow = "1,Alex,Test,M,Not A Category,Club,,points\n";

      const dryRun = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
        headers: { cookie },
        payload: { csv: header + badRow },
      });
      const preview = EntriesImportDryRunResponseSchema.parse(dryRun.json());
      expect(preview.valid).toBe(false);
      expect(preview.errors.some((error) => error.column === "category")).toBe(true);

      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie },
      });
      expect(EntriesListResponseSchema.parse(listed.json()).entries).toHaveLength(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects dry_run=yes with 400 bad_request", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Dry run query",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=yes`,
        headers: { cookie },
        payload: { csv: sampleCsv() },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("bad_request");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects commit without Idempotency-Key", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "No idempotency",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie },
        payload: { csv: sampleCsv() },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("idempotency_key_required");
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie },
      });
      expect(EntriesListResponseSchema.parse(listed.json()).entries).toHaveLength(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 when the caller lacks import_entries_or_records (#156)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Judge import denied",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["judge"]);
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "judge-import" },
        payload: { csv: sampleCsv() },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 403 when the official is scoped to a different meeting (#156)", async () => {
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
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookieA = await raceSecretaryCookie(db, paths, sessionSecret, meetingA.id);
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingB.id}/entries/import`,
        headers: { cookie: cookieA, [IDEMPOTENCY_KEY_HEADER]: "wrong-meeting" },
        payload: { csv: sampleCsv() },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects commit with invalid CSV via csv_invalid and writes no entries (#156)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Invalid csv commit",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const header =
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
      const badRow = "9,Alex,Test,M,Not A Category,Club,,points\n";
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "bad-csv-commit" },
        payload: { csv: header + badRow },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("csv_invalid");
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie },
      });
      expect(EntriesListResponseSchema.parse(listed.json()).entries).toHaveLength(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects commit when a race number is already used (#156)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Duplicate race import",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "import-dup-first" },
        payload: { csv: sampleCsv() },
      });
      expect(first.statusCode).toBe(200);

      const dupRow = [
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events",
        "1,Duplicate,Rider,M,Elite Men,Club,,points",
      ].join("\n");
      const second = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "import-dup-second" },
        payload: { csv: dupRow },
      });
      expect(second.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(second.json()).error.code).toBe("csv_invalid");
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/entries`,
        headers: { cookie },
      });
      expect(EntriesListResponseSchema.parse(listed.json()).entries).toHaveLength(13);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns ApiErrorResponse on body over Fastify limit (#160)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Oversize body",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
        headers: { cookie },
        payload: { csv: "x".repeat(ENTRIES_IMPORT_BODY_LIMIT_BYTES) },
      });
      expect(res.statusCode).toBe(413);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("payload_too_large");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects unauthenticated oversized body with 401 before buffering it (#264)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Unauth oversize body",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      for (const query of ["?dry_run=true", ""]) {
        const res = await app.inject({
          method: "POST",
          url: `/api/v1/meetings/${meeting.id}/entries/import${query}`,
          payload: { csv: "x".repeat(ENTRIES_IMPORT_BODY_LIMIT_BYTES) },
        });
        expect(res.statusCode).toBe(401);
        expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("unauthorized");
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects dry run when row count exceeds ENTRIES_IMPORT_MAX_ROWS (#160)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Too many rows dry run",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const header =
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
      const rows = Array.from(
        { length: ENTRIES_IMPORT_MAX_ROWS + 1 },
        (_, index) => `${index + 1},A,B,M,Elite Men,Club,,points`,
      ).join("\n");
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import?dry_run=true`,
        headers: { cookie },
        payload: { csv: `${header}${rows}` },
      });
      expect(res.statusCode).toBe(200);
      const preview = EntriesImportDryRunResponseSchema.parse(res.json());
      expect(preview.valid).toBe(false);
      expect(preview.errors.some((error) => error.column === "row")).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects commit when row count exceeds ENTRIES_IMPORT_MAX_ROWS (#160)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Too many rows commit",
        ...meetingDatesFromNow(),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
      const cookie = await raceSecretaryCookie(db, paths, sessionSecret, meeting.id);
      const header =
        "race_number,first_name,last_name,gender,category,province_or_club,csa_id,events\n";
      const rows = Array.from(
        { length: ENTRIES_IMPORT_MAX_ROWS + 1 },
        (_, index) => `${index + 1},A,B,M,Elite Men,Club,,points`,
      ).join("\n");
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/entries/import`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "too-many-rows" },
        payload: { csv: `${header}${rows}` },
      });
      expect(res.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(res.json()).error.code).toBe("csv_invalid");
    } finally {
      await app.close();
      db.close();
    }
  });
});
