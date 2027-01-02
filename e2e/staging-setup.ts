import { request } from "@playwright/test";

/** Meetings the race-day test makes. Anything else means this is not a staging server. */
const TEST_MEETING = /^Race day (phone-375|desktop-1920)$/;

/**
 * Before the staging run: wait for the new build to answer, and refuse a server that holds any
 * meeting the tests did not make, so they never add races to a real one.
 */
export default async function stagingSetup() {
  const baseURL = process.env.E2E_BASE_URL;
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!baseURL || !password) {
    throw new Error("Set E2E_BASE_URL and E2E_ADMIN_PASSWORD (see scripts/staging-tests.sh).");
  }
  const api = await request.newContext({ baseURL });
  try {
    await waitForHealth(api, process.env.E2E_EXPECTED_REVISION);
    const login = await api.post("/api/v1/admin/login", {
      data: { password, deviceLabel: "staging-tests" },
    });
    if (!login.ok()) {
      throw new Error(`Staging admin login failed: ${login.status()}`);
    }
    const listed = await api.get("/api/v1/meetings");
    if (!listed.ok()) {
      throw new Error(`Could not list the meetings: ${listed.status()}`);
    }
    const { meetings } = (await listed.json()) as { meetings: { name: string }[] };
    const others = meetings.filter((meeting) => !TEST_MEETING.test(meeting.name));
    if (others.length > 0) {
      throw new Error(
        `This server has ${others.length} meeting(s) the tests did not make, so it is not a staging server. Nothing was changed.`,
      );
    }
  } finally {
    // Leave no admin login behind; this does nothing when the login failed.
    await api.post("/api/v1/auth/logout").catch(() => undefined);
    await api.dispose();
  }
}

async function waitForHealth(
  api: Awaited<ReturnType<typeof request.newContext>>,
  expectedRevision: string | undefined,
) {
  const deadline = Date.now() + 180_000;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const response = await api.get("/api/v1/health", { timeout: 10_000 });
      const revision = response.ok()
        ? (((await response.json()) as { revision?: string }).revision ?? "without a commit")
        : null;
      if (revision && (!expectedRevision || revision === expectedRevision)) {
        return;
      }
      last = revision ? `build ${revision}, expected ${expectedRevision}` : `${response.status()}`;
    } catch {
      last = "no answer";
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  throw new Error(`Staging did not become ready in 3 minutes (last: ${last}).`);
}
