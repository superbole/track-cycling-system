import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  BLOCK_TITLE_MEN_1500M,
  BLOCK_TITLE_WOMEN_1500M,
  IDEMPOTENCY_KEY_HEADER,
  RecordsImportCommitResponseSchema,
  RecordsImportDryRunResponseSchema,
  RecordsListOfficialResponseSchema,
  RecordsListResponseSchema,
  RecordsLockResponseSchema,
  RecordsMappingResponseSchema,
  VersionConflictResponseSchema,
} from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { listAuditEntries } from "../audit/index.js";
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
import { buildSyntheticRecordsXlsxBuffer } from "./synthetic-xlsx.js";

const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

function futureMeetingDates(offsetDays = 45): { startDate: string; endDate: string } {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + offsetDays);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function syntheticMenCsv(): string {
  const rows = [
    [BLOCK_TITLE_MEN_1500M],
    ["Category", "Time", "Competitor", "Province", "Location", "Date"],
    ["U/13", "1:33.44", "Youth A. Sample", "WC", "Velodrome A", "2020-01-15"],
    ["Elite", "02:12.2", "Pro B. Sample", "GP", "Velodrome B", "2019-06-01"],
  ];
  return rows.map((row) => row.join(",")).join("\n");
}

function syntheticWomenCsv(): string {
  const rows = [
    [BLOCK_TITLE_WOMEN_1500M],
    ["Category", "Time", "Competitor", "Province", "Location", "Date"],
    ["Open Masters", "1:45.00", "Master W. Sample", "WC", "Venue", "2021-01-01"],
  ];
  return rows.map((row) => row.join(",")).join("\n");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function openTestDb() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-records-import-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: {
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_SESSION_SECRET: "records-test-secret",
    },
  });
  return { db, sessionSecret: "records-test-secret", paths };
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

type OfficialRole = "race_secretary" | "pc" | "judge" | "live_screen" | "race_director";

async function officialCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: OfficialRole[],
): Promise<string> {
  const keys = loadQrSigningKey(paths);
  const official = createOfficialWithRoles(db, {
    meetingId,
    personName: "Synthetic Official",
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

function createNationalMeeting(db: SqliteDatabase, name: string) {
  const dates = futureMeetingDates();
  return createMeeting(db, {
    name,
    ...dates,
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
}

describe("national records import", () => {
  it("allows mapping before any records are imported", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Empty mapping");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const body = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      expect(body.allLocked).toBe(false);
      const eliteMen = body.mappings.find((m) => m.categoryId === "elite-men");
      const putNull = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-before-import" },
        payload: {
          version: body.version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: null }],
        },
      });
      expect(putNull.statusCode).toBe(200);

      const putUnknown = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-before-import-elite" },
        payload: {
          version: RecordsMappingResponseSchema.parse(JSON.parse(putNull.body)).version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: "Elite" }],
        },
      });
      expect(putUnknown.statusCode).toBe(400);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("keeps record mapping gender-specific (men's bands cannot map to women's categories and vice versa)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Gender mapping");
      const cookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["race_secretary"]);
      for (const [key, name, csv, sheetGender] of [
        ["gm-men", "synthetic-men.csv", syntheticMenCsv(), "M"],
        ["gm-women", "synthetic-women.csv", syntheticWomenCsv(), "W"],
      ] as const) {
        const res = await app.inject({
          method: "POST",
          url: `/api/v1/meetings/${meeting.id}/records/import`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
          payload: {
            fileName: name,
            fileBase64: Buffer.from(csv, "utf8").toString("base64"),
            scope: "national",
            sheetGender,
          },
        });
        expect(res.statusCode).toBe(200);
      }
      const get = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie },
      });
      const body = RecordsMappingResponseSchema.parse(JSON.parse(get.body));
      expect(body.availableRecordCategories.M).toContain("Elite");
      expect(body.availableRecordCategories.M).not.toContain("Open Masters");
      expect(body.availableRecordCategories.W).toContain("Open Masters");
      expect(body.availableRecordCategories.W).not.toContain("Elite");

      const put = (categoryId: string, recordCategory: string, key: string, version: number) =>
        app.inject({
          method: "PUT",
          url: `/api/v1/meetings/${meeting.id}/records/mapping`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
          payload: { version, mappings: [{ categoryId, recordCategory }] },
        });

      expect((await put("masters-women-open", "Elite", "gm-1", body.version)).statusCode).toBe(400);
      expect((await put("elite-men", "Open Masters", "gm-2", body.version)).statusCode).toBe(400);
      const ok = await put("elite-men", "Elite", "gm-3", body.version);
      expect(ok.statusCode).toBe(200);
      const okBody = RecordsMappingResponseSchema.parse(JSON.parse(ok.body));
      expect(okBody.mappings.find((m) => m.categoryId === "elite-men")?.recordCategory).toBe(
        "Elite",
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("imports CSV with dry run, mapping, lock, mapping freeze, and locked re-import guard", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Records Meeting");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const pcCookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"]);

      const menBody = {
        fileName: "synthetic-men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };

      const dryMen = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import?dry_run=true`,
        headers: { cookie: secretaryCookie },
        payload: menBody,
      });
      expect(dryMen.statusCode).toBe(200);
      const dryMenBody = RecordsImportDryRunResponseSchema.parse(JSON.parse(dryMen.body));
      expect(dryMenBody.valid).toBe(true);
      expect(dryMenBody.recordCount).toBe(2);

      const commitMen = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "rec-men-1" },
        payload: menBody,
      });
      expect(commitMen.statusCode).toBe(200);
      RecordsImportCommitResponseSchema.parse(JSON.parse(commitMen.body));

      const womenBody = {
        fileName: "synthetic-women.csv",
        fileBase64: Buffer.from(syntheticWomenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "W" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "rec-women-1" },
        payload: womenBody,
      });

      const list = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records`,
        headers: { cookie: secretaryCookie },
      });
      const listBody = RecordsListOfficialResponseSchema.parse(JSON.parse(list.body));
      expect(listBody.records).toHaveLength(3);

      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      expect(mappingBody.allLocked).toBe(false);
      expect(mappingBody.availableRecordCategories.W).toContain("Open Masters");

      const mastersWomen = mappingBody.mappings.find((m) => m.categoryId === "masters-women-open");
      const mapUnlocked = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-1" },
        payload: {
          version: mappingBody.version,
          mappings: [
            {
              categoryId: mastersWomen!.categoryId,
              recordCategory: "Open Masters",
            },
          ],
        },
      });
      expect(mapUnlocked.statusCode).toBe(200);

      const lock = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/lock`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "lock-1" },
        payload: {},
      });
      const lockBody = RecordsLockResponseSchema.parse(JSON.parse(lock.body));
      expect(lockBody.lockedCount).toBe(3);

      const mappingLockedGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      expect(RecordsMappingResponseSchema.parse(JSON.parse(mappingLockedGet.body)).allLocked).toBe(
        true,
      );

      const mapWhenLocked = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-locked" },
        payload: {
          version: RecordsMappingResponseSchema.parse(JSON.parse(mappingLockedGet.body)).version,
          mappings: [
            {
              categoryId: mastersWomen!.categoryId,
              recordCategory: "Elite",
            },
          ],
        },
      });
      expect(mapWhenLocked.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(mapWhenLocked.json()).error.code).toBe("records_locked");

      const dryConflict = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import?dry_run=true`,
        headers: { cookie: secretaryCookie },
        payload: {
          ...menBody,
          fileBase64: Buffer.from(syntheticMenCsv().replace("02:12.2", "02:10.0"), "utf8").toString(
            "base64",
          ),
        },
      });
      const conflictBody = RecordsImportDryRunResponseSchema.parse(JSON.parse(dryConflict.body));
      expect(conflictBody.valid).toBe(false);
      expect(conflictBody.lockedConflicts.length).toBeGreaterThan(0);

      const commitConflict = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "rec-conflict" },
        payload: {
          ...menBody,
          fileBase64: Buffer.from(syntheticMenCsv().replace("02:12.2", "02:10.0"), "utf8").toString(
            "base64",
          ),
        },
      });
      expect(commitConflict.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(commitConflict.json()).error.code).toBe("records_locked");

      const postLockImport = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "post-lock-import" },
        payload: womenBody,
      });
      expect(postLockImport.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(postLockImport.json()).error.code).toBe("records_locked");

      const replayMen = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "rec-men-1" },
        payload: menBody,
      });
      expect(replayMen.statusCode).toBe(200);
      RecordsImportCommitResponseSchema.parse(JSON.parse(replayMen.body));

      const audits = listAuditEntries(db, { meetingId: meeting.id });
      expect(audits.entries.some((e) => e.action === "records.import")).toBe(true);
      expect(audits.entries.some((e) => e.action === "records.lock")).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("imports a synthetic .xlsx workbook", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "XLSX Meeting");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const xlsx = await buildSyntheticRecordsXlsxBuffer();
      const payload = {
        fileName: "synthetic-national.xlsx",
        fileBase64: xlsx.toString("base64"),
        scope: "national" as const,
      };

      const dry = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import?dry_run=true`,
        headers: { cookie: secretaryCookie },
        payload,
      });
      expect(dry.statusCode).toBe(200);
      const dryBody = RecordsImportDryRunResponseSchema.parse(JSON.parse(dry.body));
      expect(dryBody.valid).toBe(true);
      expect(dryBody.recordCount).toBe(3);

      const commit = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "xlsx-1" },
        payload,
      });
      expect(commit.statusCode).toBe(200);
      expect(RecordsImportCommitResponseSchema.parse(JSON.parse(commit.body)).importedCount).toBe(
        3,
      );
    } finally {
      await app.close();
      db.close();
    }
  });

  it("enforces RBAC, meeting scope, lock role, and idempotent import replay", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meetingA = createNationalMeeting(db, "Meeting A");
      const meetingB = createNationalMeeting(db, "Meeting B");
      const secretaryA = await officialCookie(db, paths, sessionSecret, meetingA.id, [
        "race_secretary",
      ]);
      const judgeA = await officialCookie(db, paths, sessionSecret, meetingA.id, ["judge"]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };

      const judgeImport = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/records/import`,
        headers: { cookie: judgeA, [IDEMPOTENCY_KEY_HEADER]: "judge-import" },
        payload: menBody,
      });
      expect(judgeImport.statusCode).toBe(403);

      const crossMeeting = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meetingB.id}/records`,
        headers: { cookie: secretaryA },
      });
      expect(crossMeeting.statusCode).toBe(403);

      const secretaryLock = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/records/lock`,
        headers: { cookie: secretaryA, [IDEMPOTENCY_KEY_HEADER]: "sec-lock" },
        payload: {},
      });
      expect(secretaryLock.statusCode).toBe(403);

      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/records/import`,
        headers: { cookie: secretaryA, [IDEMPOTENCY_KEY_HEADER]: "scope-import-men" },
        payload: menBody,
      });

      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/records/import`,
        headers: { cookie: secretaryA, [IDEMPOTENCY_KEY_HEADER]: "replay-import" },
        payload: menBody,
      });
      expect(first.statusCode).toBe(200);
      const firstBody = RecordsImportCommitResponseSchema.parse(JSON.parse(first.body));

      const replay = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meetingA.id}/records/import`,
        headers: { cookie: secretaryA, [IDEMPOTENCY_KEY_HEADER]: "replay-import" },
        payload: menBody,
      });
      expect(replay.statusCode).toBe(200);
      expect(RecordsImportCommitResponseSchema.parse(JSON.parse(replay.body))).toEqual(firstBody);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replays mapping saves with the same idempotency key", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Mapping replay");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-replay-import" },
        payload: menBody,
      });
      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      const eliteMen = mappingBody.mappings.find((m) => m.categoryId === "elite-men");
      const payload = {
        version: mappingBody.version,
        mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: "Elite" }],
      };
      const first = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-replay" },
        payload,
      });
      expect(first.statusCode).toBe(200);
      const firstJson = JSON.parse(first.body);

      const replay = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-replay" },
        payload,
      });
      expect(replay.statusCode).toBe(200);
      expect(JSON.parse(replay.body)).toEqual(firstJson);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects unknown mapping record categories and accepts null exclusions", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Mapping validation");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-val-import" },
        payload: menBody,
      });
      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      const eliteMen = mappingBody.mappings.find((m) => m.categoryId === "elite-men");
      const bad = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-bad-cat" },
        payload: {
          version: mappingBody.version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: "NotARealCategory" }],
        },
      });
      expect(bad.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(bad.json()).error.code).toBe("records_mapping_invalid");

      const exclude = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-null-cat" },
        payload: {
          version: mappingBody.version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: null }],
        },
      });
      expect(exclude.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("saves a partial import mapping with untouched unavailable defaults but rejects explicit bad choices (#300)", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Partial mapping");
      const cookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["race_secretary"]);
      const importSheet = async (csv: string, gender: "M" | "W", key: string) =>
        app.inject({
          method: "POST",
          url: `/api/v1/meetings/${meeting.id}/records/import`,
          headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: key },
          payload: {
            fileName: "partial.csv",
            fileBase64: Buffer.from(csv, "utf8").toString("base64"),
            scope: "national" as const,
            sheetGender: gender,
          },
        });
      expect((await importSheet(syntheticMenCsv(), "M", "partial-m")).statusCode).toBe(200);
      expect((await importSheet(syntheticWomenCsv(), "W", "partial-w")).statusCode).toBe(200);

      const get = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie },
      });
      const body = RecordsMappingResponseSchema.parse(get.json());
      const unavailable = body.mappings.filter(
        (m) =>
          m.recordCategory !== null &&
          !body.availableRecordCategories[m.gender === "W" ? "W" : "M"].includes(m.recordCategory),
      );
      expect(unavailable.length).toBeGreaterThan(0);
      expect(body.availableRecordCategories.M).not.toEqual(body.availableRecordCategories.W);

      const exclude = body.mappings.find((m) => m.categoryId === "elite-men")!;
      const ok = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "partial-save" },
        payload: {
          version: body.version,
          mappings: body.mappings.map((m) => ({
            categoryId: m.categoryId,
            recordCategory: m.categoryId === exclude.categoryId ? null : m.recordCategory,
          })),
        },
      });
      expect(ok.statusCode).toBe(200);
      const saved = RecordsMappingResponseSchema.parse(ok.json());

      const menOnly = body.availableRecordCategories.M.find(
        (c) => !body.availableRecordCategories.W.includes(c),
      )!;
      const womenCat = body.mappings.find((m) => m.gender === "W" && m.recordCategory !== menOnly)!;
      const cross = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "partial-cross" },
        payload: {
          version: saved.version,
          mappings: [{ categoryId: womenCat.categoryId, recordCategory: menOnly }],
        },
      });
      expect(cross.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(cross.json()).error.code).toBe("records_mapping_invalid");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 when a second official saves with a stale mapping version", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Mapping version two officials");
      const officialA = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const officialB = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: officialA, [IDEMPOTENCY_KEY_HEADER]: "two-off-import" },
        payload: menBody,
      });
      const getA = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: officialA },
      });
      const getB = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: officialB },
      });
      const bodyA = RecordsMappingResponseSchema.parse(JSON.parse(getA.body));
      const bodyB = RecordsMappingResponseSchema.parse(JSON.parse(getB.body));
      expect(bodyA.version).toBe(bodyB.version);
      const eliteMen = bodyA.mappings.find((m) => m.categoryId === "elite-men");
      const u13Boys = bodyA.mappings.find((m) => m.categoryId === "u13-boys");

      const saveA = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: officialA, [IDEMPOTENCY_KEY_HEADER]: "two-off-a" },
        payload: {
          version: bodyA.version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: "Elite" }],
        },
      });
      expect(saveA.statusCode).toBe(200);

      const saveB = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: officialB, [IDEMPOTENCY_KEY_HEADER]: "two-off-b" },
        payload: {
          version: bodyB.version,
          mappings: [{ categoryId: u13Boys!.categoryId, recordCategory: "U13" }],
        },
      });
      expect(saveB.statusCode).toBe(409);
      VersionConflictResponseSchema.parse(saveB.json());
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 when mapping save uses a stale version", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Mapping version");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-ver-import" },
        payload: menBody,
      });
      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      const eliteMen = mappingBody.mappings.find((m) => m.categoryId === "elite-men");
      const firstSave = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-ver-1" },
        payload: {
          version: mappingBody.version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: "Elite" }],
        },
      });
      expect(firstSave.statusCode).toBe(200);

      const stale = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-ver-stale" },
        payload: {
          version: mappingBody.version,
          mappings: [{ categoryId: eliteMen!.categoryId, recordCategory: "U13" }],
        },
      });
      expect(stale.statusCode).toBe(409);
      VersionConflictResponseSchema.parse(stale.json());
    } finally {
      await app.close();
      db.close();
    }
  });

  it("reports locked rows with metadata-only changes as unchanged on dry run", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Locked metadata dry run");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const pcCookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "locked-meta-1" },
        payload: menBody,
      });
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/lock`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "locked-meta-lock" },
        payload: {},
      });
      const dry = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import?dry_run=true`,
        headers: { cookie: secretaryCookie },
        payload: {
          ...menBody,
          fileBase64: Buffer.from(
            syntheticMenCsv().replace("Pro B. Sample", "Other B. Sample"),
            "utf8",
          ).toString("base64"),
        },
      });
      const body = RecordsImportDryRunResponseSchema.parse(JSON.parse(dry.body));
      expect(body.lockedConflicts).toHaveLength(0);
      expect(body.lockedUnchanged.length).toBeGreaterThan(0);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects provincial imports when body province mismatches the meeting", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const dates = futureMeetingDates();
      const meeting = createMeeting(db, {
        name: "Provincial WC",
        ...dates,
        venue: "Velodrome",
        trackLengthM: 250,
        level: "provincial",
        province: "WC",
      });
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "provincial" as const,
        sheetGender: "M" as const,
        province: "GP",
      };
      const bad = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import?dry_run=true`,
        headers: { cookie: secretaryCookie },
        payload: menBody,
      });
      expect(bad.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(bad.json()).error.code).toBe("records_province_mismatch");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("refuses records lock when the meeting has no imported records", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Empty lock");
      const pcCookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"]);
      const lock = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/lock`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "empty-lock" },
        payload: {},
      });
      expect(lock.statusCode).toBe(422);
      expect(ApiErrorResponseSchema.parse(lock.json()).error.code).toBe("records_lock_empty");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("includes holder names for Race Director on GET records", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Director holder names");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const directorCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_director",
      ]);
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "director-import" },
        payload: {
          fileName: "men.csv",
          fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
          scope: "national" as const,
          sheetGender: "M" as const,
        },
      });
      const list = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records`,
        headers: { cookie: directorCookie },
      });
      const body = RecordsListOfficialResponseSchema.parse(JSON.parse(list.body));
      expect(body.records.some((r) => r.holderName != null && r.holderName.length > 0)).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("rejects mapping writes with unknown category ids", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Unknown mapping category");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      const bad = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "unknown-cat" },
        payload: {
          version: mappingBody.version,
          mappings: [{ categoryId: "not-a-real-category", recordCategory: "Elite" }],
        },
      });
      expect(bad.statusCode).toBe(400);
      expect(ApiErrorResponseSchema.parse(bad.json()).error.message).toContain("Unknown category");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("denies mapping writes without import permission and hides holder names from live screen", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Live screen records");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const judgeCookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["judge"]);
      const liveCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "live_screen",
      ]);
      const menBody = {
        fileName: "men.csv",
        fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
        scope: "national" as const,
        sheetGender: "M" as const,
      };
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "perm-import" },
        payload: menBody,
      });
      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: liveCookie },
      });
      expect(mappingGet.statusCode).toBe(200);
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      expect(mappingBody.mappings.length).toBeGreaterThan(0);

      const judgeMap = await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: judgeCookie, [IDEMPOTENCY_KEY_HEADER]: "judge-map" },
        payload: {
          version: mappingBody.version,
          mappings: [
            {
              categoryId: mappingBody.mappings[0]!.categoryId,
              recordCategory: "Elite",
            },
          ],
        },
      });
      expect(judgeMap.statusCode).toBe(403);

      const list = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records`,
        headers: { cookie: liveCookie },
      });
      const listBody = RecordsListResponseSchema.parse(JSON.parse(list.body));
      for (const record of listBody.records) {
        expect(record).not.toHaveProperty("holderName");
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("replays records lock with the same idempotency key", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createNationalMeeting(db, "Lock replay");
      const secretaryCookie = await officialCookie(db, paths, sessionSecret, meeting.id, [
        "race_secretary",
      ]);
      const pcCookie = await officialCookie(db, paths, sessionSecret, meeting.id, ["pc"]);
      await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "lock-replay-import" },
        payload: {
          fileName: "men.csv",
          fileBase64: Buffer.from(syntheticMenCsv(), "utf8").toString("base64"),
          scope: "national" as const,
          sheetGender: "M" as const,
        },
      });
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/lock`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "lock-replay-key" },
        payload: {},
      });
      expect(first.statusCode).toBe(200);
      const firstBody = RecordsLockResponseSchema.parse(JSON.parse(first.body));
      const replay = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/lock`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "lock-replay-key" },
        payload: {},
      });
      expect(replay.statusCode).toBe(200);
      expect(RecordsLockResponseSchema.parse(JSON.parse(replay.body))).toEqual(firstBody);
    } finally {
      await app.close();
      db.close();
    }
  });
});
