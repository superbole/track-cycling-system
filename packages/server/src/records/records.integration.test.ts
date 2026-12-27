import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  BLOCK_TITLE_MEN_1500M,
  BLOCK_TITLE_WOMEN_1500M,
  IDEMPOTENCY_KEY_HEADER,
  RecordsImportCommitResponseSchema,
  RecordsImportDryRunResponseSchema,
  RecordsListOfficialResponseSchema,
  RecordsLockResponseSchema,
  RecordsMappingResponseSchema,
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

const PUBLIC_URL = "https://tcs.example.local";
const tempDirs: string[] = [];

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

async function officialCookie(
  db: SqliteDatabase,
  paths: ReturnType<typeof resolveDataPaths>,
  sessionSecret: string,
  meetingId: string,
  roles: Array<"race_secretary" | "pc">,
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

describe("national records import", () => {
  it("imports CSV with dry run, mapping, lock, and locked re-import guard", async () => {
    const { db, paths, sessionSecret } = await openTestDb();
    const app = await buildTestApp(db, paths, sessionSecret);
    try {
      const meeting = createMeeting(db, {
        name: "Records Meeting",
        startDate: "2026-12-25",
        endDate: "2026-12-26",
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      });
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
      expect(listBody.records.some((r) => r.recordCategory === "Open Masters")).toBe(true);

      const mappingGet = await app.inject({
        method: "GET",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie },
      });
      const mappingBody = RecordsMappingResponseSchema.parse(JSON.parse(mappingGet.body));
      expect(mappingBody.availableRecordCategories.W).toContain("Open Masters");

      const mastersWomen = mappingBody.mappings.find((m) => m.categoryId === "masters-women-open");
      await app.inject({
        method: "PUT",
        url: `/api/v1/meetings/${meeting.id}/records/mapping`,
        headers: { cookie: secretaryCookie, [IDEMPOTENCY_KEY_HEADER]: "map-1" },
        payload: {
          mappings: [
            {
              categoryId: mastersWomen!.categoryId,
              recordCategory: "Open Masters",
            },
          ],
        },
      });

      const lock = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/lock`,
        headers: { cookie: pcCookie, [IDEMPOTENCY_KEY_HEADER]: "lock-1" },
        payload: {},
      });
      const lockBody = RecordsLockResponseSchema.parse(JSON.parse(lock.body));
      expect(lockBody.lockedCount).toBe(3);

      const dryConflict = await app.inject({
        method: "POST",
        url: `/api/v1/meetings/${meeting.id}/records/import?dry_run=true`,
        headers: { cookie: secretaryCookie },
        payload: {
          ...menBody,
          fileBase64: Buffer.from(
            syntheticMenCsv().replace("02:12.2", "02:10.0"),
            "utf8",
          ).toString("base64"),
        },
      });
      const conflictBody = RecordsImportDryRunResponseSchema.parse(JSON.parse(dryConflict.body));
      expect(conflictBody.valid).toBe(false);
      expect(conflictBody.lockedConflicts.length).toBeGreaterThan(0);

      const audits = listAuditEntries(db, { meetingId: meeting.id });
      expect(audits.entries.some((e) => e.action === "records.import")).toBe(true);
      expect(audits.entries.some((e) => e.action === "records.lock")).toBe(true);
    } finally {
      await app.close();
      db.close();
    }
  });
});