import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  PROGRAMME_IMPORT_SAMPLE_CSV,
  ProgrammeImportCommitResponseSchema,
  ProgrammeImportDryRunResponseSchema,
  RacesListResponseSchema,
} from "@tcs/shared";
import writeExcelFile from "write-excel-file/node";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { listAuditEntries } from "../audit/index.js";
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
import { utcNowIso } from "../db/time.js";

const PUBLIC_URL = "https://tcs.example.local";
const SECRET = "programme-import-secret";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "tcs-programme-import-"));
  tempDirs.push(root);
  const paths = resolveDataPaths({ TCS_DATA_DIR: root, TCS_MODE: "local" });
  const { db } = await initDatabase({
    paths,
    env: { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_SESSION_SECRET: SECRET },
  });
  const keys = loadQrSigningKey(paths);
  const app = await buildApp({
    db,
    resolveAuth: createResolveAuth({ getDb: () => db, sessionSecret: SECRET }),
    sessionSecret: SECRET,
    qrPublicKey: keys.publicKey,
    qrPrivateKey: keys.privateKey,
    cookieSecure: false,
    publicUrl: PUBLIC_URL,
  });
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 60);
  const day = start.toISOString().slice(0, 10);
  const meeting = createMeeting(db, {
    name: "Programme Import Meeting",
    startDate: day,
    endDate: day,
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const cookieFor = async (roles: ("race_secretary" | "judge")[], name: string) => {
    const official = createOfficialWithRoles(db, {
      meetingId: meeting.id,
      personName: name,
      roles,
    });
    const token = await issueQrToken(db, keys.privateKey, {
      officialId: official.id,
      publicUrl: PUBLIC_URL,
      actor: { role: "system_admin" },
    });
    const session = createOfficialSession(db, { tokenId: token.id, expiresAt: token.expiresAt });
    return `${SESSION_COOKIE_NAME}=${signSessionCookieValue(session.id, SECRET)}`;
  };
  return { app, db, meeting, cookieFor };
}

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const url = (id: string, dry = false) =>
  `/api/v1/meetings/${id}/programme/import${dry ? "?dry_run=true" : ""}`;

function publish(db: SqliteDatabase, meetingId: string): void {
  const now = utcNowIso();
  db.prepare(`UPDATE Meeting SET published_at = ?, updated_at = ? WHERE id = ?`).run(
    now,
    now,
    meetingId,
  );
}

function raceCount(db: SqliteDatabase): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM Race`).get() as { n: number }).n;
}

const HEADER = "event_no,discipline,group_name,categories,distance,unit,sprint_interval";

describe("programme import", () => {
  it("serves the sample template to programme builders only", async () => {
    const { app, cookieFor } = await setup();
    const ok = await app.inject({
      method: "GET",
      url: "/api/v1/programme/sample.csv",
      headers: { cookie: await cookieFor(["race_secretary"], "Sec One") },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("text/csv");
    expect(ok.body).toBe(PROGRAMME_IMPORT_SAMPLE_CSV);
    const denied = await app.inject({
      method: "GET",
      url: "/api/v1/programme/sample.csv",
      headers: { cookie: await cookieFor(["judge"], "Judge One") },
    });
    expect(denied.statusCode).toBe(403);
    await app.close();
  });

  it("dry run previews races with laps and saves nothing", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    const response = await app.inject({
      method: "POST",
      url: url(meeting.id, true),
      headers: { cookie },
      payload: { fileName: "programme.csv", fileBase64: b64(PROGRAMME_IMPORT_SAMPLE_CSV) },
    });
    expect(response.statusCode).toBe(200);
    const body = ProgrammeImportDryRunResponseSchema.parse(response.json());
    expect(body.valid).toBe(true);
    expect(body.races.map((r) => r.laps)).toEqual([40, 80, 40, 6]);
    expect(raceCount(db)).toBe(0);
    await app.close();
  });

  it("dry run lists row and column errors incl. duplicates against the programme", async () => {
    const { app, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    await app.inject({
      method: "POST",
      url: `/api/v1/meetings/${meeting.id}/races`,
      headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "seed-race-1" },
      payload: {
        eventNo: 5,
        discipline: "scratch",
        raceGroup: "Existing",
        categories: ["elite-men"],
        distanceValue: 10,
        distanceUnit: "km",
      },
    });
    const csv = [
      HEADER,
      "5,scratch,,Elite Men,10,km,",
      "6,scratch,,Nobody,10,km,",
      "6,wheelie,,Elite Men,x,km,",
    ].join("\n");
    const response = await app.inject({
      method: "POST",
      url: url(meeting.id, true),
      headers: { cookie },
      payload: { fileName: "p.csv", fileBase64: b64(csv) },
    });
    const body = ProgrammeImportDryRunResponseSchema.parse(response.json());
    expect(body.valid).toBe(false);
    expect(body.races).toEqual([]);
    expect(body.errors.map((e) => `${e.row}:${e.column}`)).toEqual([
      "2:event_no",
      "3:categories",
      "4:event_no",
      "4:discipline",
      "4:distance",
    ]);
    await app.close();
  });

  it("commits csv all-or-nothing, audited, and replays idempotently", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    const send = (key: string | undefined, csv = PROGRAMME_IMPORT_SAMPLE_CSV) =>
      app.inject({
        method: "POST",
        url: url(meeting.id),
        headers: key ? { cookie, [IDEMPOTENCY_KEY_HEADER]: key } : { cookie },
        payload: { fileName: "p.csv", fileBase64: b64(csv) },
      });

    expect((await send(undefined)).statusCode).toBe(400);
    expect(raceCount(db)).toBe(0);

    const first = await send("import-key-1");
    expect(first.statusCode).toBe(200);
    expect(ProgrammeImportCommitResponseSchema.parse(first.json())).toMatchObject({
      importedCount: 4,
      eventNos: [1, 2, 3, 4],
    });
    expect(raceCount(db)).toBe(4);

    const replay = await send("import-key-1");
    expect(replay.statusCode).toBe(200);
    expect(raceCount(db)).toBe(4);

    const again = await send("import-key-2");
    expect(again.statusCode).toBe(400);
    expect(ApiErrorResponseSchema.parse(again.json()).error.code).toBe("programme_import_invalid");
    expect(raceCount(db)).toBe(4);

    const audit = listAuditEntries(db, { meetingId: meeting.id }).entries.filter(
      (e) => e.action === "programme.import",
    );
    expect(audit).toHaveLength(1);

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/meetings/${meeting.id}/races`,
      headers: { cookie },
    });
    const races = RacesListResponseSchema.parse(list.json()).races;
    expect(races.map((r) => r.raceGroup)).toEqual([
      "Elite Men",
      "Elite Women",
      "Juniors combined",
      "Elite Men",
    ]);
    await app.close();
  });

  it("rejects an invalid file on commit without saving any race", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    const csv = [HEADER, "1,scratch,,Elite Men,10,km,", "2,scratch,,Nobody,10,km,"].join("\n");
    const response = await app.inject({
      method: "POST",
      url: url(meeting.id),
      headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "bad-1" },
      payload: { fileName: "p.csv", fileBase64: b64(csv) },
    });
    expect(response.statusCode).toBe(400);
    expect(raceCount(db)).toBe(0);
    await app.close();
  });

  it("reads .xlsx workbooks", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    const rows = [HEADER.split(","), ["7", "scratch", "", "Elite Men", "10", "km", ""]].map((row) =>
      row.map((value) => ({ value })),
    );
    const xlsx = await writeExcelFile([{ data: rows, sheet: "Programme" }]).toBuffer();
    const fileBase64 = Buffer.from(xlsx as Buffer).toString("base64");
    const response = await app.inject({
      method: "POST",
      url: url(meeting.id),
      headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "xlsx-1" },
      payload: { fileName: "programme.xlsx", fileBase64 },
    });
    expect(response.statusCode).toBe(200);
    expect(raceCount(db)).toBe(1);
    await app.close();
  });

  it("reads a workbook laid out the way Excel saves it", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    // Fixture: sheet "Race Programme" (with a space) before a notes sheet, shared strings,
    // styled numeric cells (0.0, #,##0), a date-formatted extra column and empty trailing rows.
    const fileBase64 = readFileSync(
      new URL("./fixtures/excel-programme.xlsx", import.meta.url),
    ).toString("base64");
    const dry = await app.inject({
      method: "POST",
      url: url(meeting.id, true),
      headers: { cookie },
      payload: { fileName: "Programme (Excel).xlsx", fileBase64 },
    });
    expect(dry.statusCode).toBe(200);
    const preview = ProgrammeImportDryRunResponseSchema.parse(dry.json());
    expect(preview.valid).toBe(true);
    expect(preview.errors).toEqual([]);
    expect(preview.rowCount).toBe(4);
    expect(
      preview.races.map((r) => [
        r.eventNo,
        r.discipline,
        r.raceGroup,
        r.distanceValue,
        r.distanceUnit,
        r.sprintIntervalLaps,
      ]),
    ).toEqual([
      [1, "scratch", "Elite Men", 10, "km", null],
      [2, "points", "Elite Women", 20, "km", 5],
      [3, "points", "Juniors combined", 40, "laps", 8],
      [4, "1500m", "Elite Men", 1500, "m", null],
    ]);
    expect(raceCount(db)).toBe(0);
    const commit = await app.inject({
      method: "POST",
      url: url(meeting.id),
      headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: "excel-1" },
      payload: { fileName: "Programme (Excel).xlsx", fileBase64 },
    });
    expect(commit.statusCode).toBe(200);
    expect(ProgrammeImportCommitResponseSchema.parse(commit.json()).eventNos).toEqual([1, 2, 3, 4]);
    expect(raceCount(db)).toBe(4);
    await app.close();
  });

  it("refuses unsupported files, corrupt workbooks and over-long files", async () => {
    const { app, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    const post = (fileName: string, fileBase64: string) =>
      app.inject({
        method: "POST",
        url: url(meeting.id, true),
        headers: { cookie },
        payload: { fileName, fileBase64 },
      });
    expect((await post("p.txt", b64("x"))).statusCode).toBe(400);
    expect((await post("p.xlsx", b64("not a zip at all, really not"))).statusCode).toBe(400);
    const manyRows = [
      HEADER,
      ...Array.from({ length: 501 }, (_, i) => `${i + 1},scratch,,Elite Men,10,km,`),
    ].join("\n");
    const over = await post("p.csv", b64(manyRows));
    expect(ProgrammeImportDryRunResponseSchema.parse(over.json()).valid).toBe(false);
    await app.close();
  });

  it("refuses import after publication and for roles that cannot build the programme", async () => {
    const { app, db, meeting, cookieFor } = await setup();
    const cookie = await cookieFor(["race_secretary"], "Sec One");
    const judge = await cookieFor(["judge"], "Judge One");
    const payload = { fileName: "p.csv", fileBase64: b64(PROGRAMME_IMPORT_SAMPLE_CSV) };
    const forbidden = await app.inject({
      method: "POST",
      url: url(meeting.id, true),
      headers: { cookie: judge },
      payload,
    });
    expect(forbidden.statusCode).toBe(403);
    publish(db, meeting.id);
    for (const dry of [true, false]) {
      const locked = await app.inject({
        method: "POST",
        url: url(meeting.id, dry),
        headers: { cookie, [IDEMPOTENCY_KEY_HEADER]: `locked-${dry}` },
        payload,
      });
      expect(locked.statusCode).toBe(409);
      expect(ApiErrorResponseSchema.parse(locked.json()).error.code).toBe("programme_locked");
    }
    expect(raceCount(db)).toBe(0);
    await app.close();
  });
});
