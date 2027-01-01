import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";

let keyCounter = 0;
export function idempotencyKey(): string {
  keyCounter += 1;
  return `e2e-${Date.now()}-${keyCounter}`;
}

function futureDate(daysFromNow: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

async function json(response: Awaited<ReturnType<APIRequestContext["get"]>>, what: string) {
  if (!response.ok()) {
    throw new Error(`${what} failed: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

/** Creates a throwaway draft meeting so programme tests do not share mutable state. */
export async function createDraftMeeting(
  api: APIRequestContext,
  name: string,
): Promise<{ meetingId: string }> {
  const meeting = await json(
    await api.post("/api/v1/meetings", {
      data: {
        name,
        startDate: futureDate(30),
        endDate: futureDate(31),
        venue: "Synthetic Velodrome",
        trackLengthM: 250,
        level: "national",
      },
    }),
    "create meeting",
  );
  return { meetingId: String(meeting.id) };
}

export async function createRace(
  api: APIRequestContext,
  meetingId: string,
  race: { eventNo: number; discipline?: string; raceGroup: string; categories?: string[] },
) {
  await json(
    await api.post(`/api/v1/meetings/${meetingId}/races`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        eventNo: race.eventNo,
        discipline: race.discipline ?? "scratch",
        raceGroup: race.raceGroup,
        categories: race.categories ?? ["elite-men"],
        distanceValue: 10,
        distanceUnit: "km",
        sprintIntervalLaps: null,
      },
    }),
    "create race",
  );
}

export async function createEntry(
  api: APIRequestContext,
  meetingId: string,
  raceNumber: string,
  categoryId = "elite-men",
) {
  await json(
    await api.post(`/api/v1/meetings/${meetingId}/entries`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        raceNumber,
        firstName: "Synthetic",
        lastName: `Rider ${raceNumber}`,
        gender: "M",
        categoryId,
        events: ["scratch"],
      },
    }),
    "create entry",
  );
}

/** Issues a QR login link for a new Race Secretary on the given meeting. */
export async function issueOfficialLoginUrl(
  api: APIRequestContext,
  meetingId: string,
): Promise<string> {
  const official = await json(
    await api.post(`/api/v1/meetings/${meetingId}/officials`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: { personName: "Synthetic Home Official", roles: ["race_secretary"] },
    }),
    "create official",
  );
  const token = await json(
    await api.post(`/api/v1/meetings/${meetingId}/tokens/generate`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: { officialId: String(official.id) },
    }),
    "generate token",
  );
  return String(token.loginUrl);
}

/** Opens a page signed in as an official (separate cookie jar from the admin storage state). */
export async function openAsOfficial(
  browser: Browser,
  baseURL: string,
  loginUrl: string,
  viewport: { width: number; height: number },
  hasTouch: boolean,
): Promise<Page> {
  const context = await browser.newContext({
    baseURL,
    viewport,
    hasTouch,
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto(loginUrl);
  await expect(page).toHaveURL(/\/entries/);
  return page;
}
