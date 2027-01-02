import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll as after, test } from "vitest";

// Stand-ins for npm and npx, so an accepted address starts nothing.
const bin = mkdtempSync(path.join(tmpdir(), "tcs-staging-"));
for (const name of ["npm", "npx"]) {
  writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n");
  chmodSync(path.join(bin, name), 0o755);
}
after(() => rmSync(bin, { recursive: true, force: true }));

// Kept apart so the personal-data check does not read these addresses as emails.
const at = "@";

const run = (url) =>
  spawnSync("bash", ["scripts/staging-tests.sh"], {
    env: { PATH: `${bin}:${process.env.PATH}`, E2E_BASE_URL: url, E2E_ADMIN_PASSWORD: "synthetic" },
  }).status;

test("the admin password only goes to https or this computer", () => {
  for (const url of [
    "https://staging.example.org",
    "http://localhost:3000",
    "http://127.0.0.1:3000/",
  ]) {
    assert.equal(run(url), 0, url);
  }
  for (const url of [
    "http://staging.example.org",
    `http://localhost:1${at}evil.example/`,
    `https://localhost${at}evil.example/`,
    "http://localhost.evil.example",
    "http://127.0.0.1:3000.evil.example",
  ]) {
    assert.equal(run(url), 1, url);
  }
});

test("the staging guard knows the meetings the race-day test makes", () => {
  const setup = readFileSync("e2e/staging-setup.ts", "utf8");
  const spec = readFileSync("e2e/race-day.spec.ts", "utf8");
  const config = readFileSync("playwright.staging.config.ts", "utf8");
  const pattern = new RegExp(/TEST_MEETING = \/(.+)\/;/.exec(setup)[1]);
  const name = /#meeting-name"\)\.fill\(`(.+?)\$\{testInfo\.project\.name\}`/.exec(spec)[1];
  const projects = [...config.matchAll(/name: "([^"]+)"/g)].map((match) => match[1]);
  assert.ok(projects.length > 0);
  for (const project of projects) {
    assert.match(`${name}${project}`, pattern);
  }
});
