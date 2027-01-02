import { expect, type APIRequestContext } from "@playwright/test";
import { createDraftMeeting, idempotencyKey } from "./helpers";

type Json = Record<string, unknown>;

export async function call(
  api: APIRequestContext,
  method: "get" | "post" | "put" | "patch",
  url: string,
  data?: object,
): Promise<Json> {
  const response = await api[method](`/api/v1${url}`, {
    headers: { "Idempotency-Key": idempotencyKey() },
    ...(data ? { data } : {}),
  });
  expect(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`).toBe(
    true,
  );
  return (await response.json()) as Json;
}

export const switchRole = (api: APIRequestContext, role: string) =>
  call(api, "post", "/admin/demo/switch-role", { role });

/** A racing race with synthetic riders on its start list, in its own meeting. */
export async function seedRace(
  api: APIRequestContext,
  name: string,
  race: {
    discipline: "points" | "scratch" | "1500m";
    distanceValue: number;
    distanceUnit: "m" | "km";
    raceGroup?: string;
    /** The four riders take turns through these categories. */
    categories?: string[];
  },
) {
  const { meetingId } = await createDraftMeeting(api, name);
  await switchRole(api, "pc");
  if (race.discipline === "1500m") {
    const csv = [
      "Men's 1500m (Rolling Start)",
      "Category,Time,Competitor,Province,Location,Date",
      "Elite,1:50.00,Synthetic Holder,WC,Velodrome A,2020-01-15",
    ].join("\n");
    await call(api, "post", `/meetings/${meetingId}/records/import`, {
      fileName: "synthetic.csv",
      fileBase64: Buffer.from(csv, "utf8").toString("base64"),
      scope: "national",
      sheetGender: "M",
    });
  }
  const categories = race.categories ?? ["elite-men"];
  const riders: string[] = [];
  for (const [index, raceNumber] of ["31", "32", "33", "34"].entries()) {
    const entry = await call(api, "post", `/meetings/${meetingId}/entries`, {
      raceNumber,
      firstName: `Reviewrider${raceNumber}`,
      lastName: "Sample",
      gender: "M",
      categoryId: categories[index % categories.length],
      events: [race.discipline],
    });
    riders.push(String(entry.id));
  }
  const created = await call(api, "post", `/meetings/${meetingId}/races`, {
    eventNo: 1,
    raceGroup: "Elite Men",
    ...race,
    categories,
  });
  const raceId = String(created.id);
  await call(api, "put", `/races/${raceId}/start-list`, {
    entries: [],
    seed: true,
    version: Number(created.version),
  });
  await setStatus(api, raceId, "racing");
  return { meetingId, raceId, riders };
}

export async function setStatus(api: APIRequestContext, raceId: string, status: string) {
  const { version } = await call(api, "get", `/races/${raceId}`);
  await call(api, "patch", `/races/${raceId}/status`, { status, version });
}
