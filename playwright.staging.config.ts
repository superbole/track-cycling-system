import { defineConfig } from "@playwright/test";

/**
 * The race-day test against a server that is already running (issue #47, SPEC.md 8.5 and 9.3).
 * Run it through `scripts/staging-tests.sh`, which checks the settings. Synthetic data only.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "race-day.spec.ts",
  globalSetup: "./e2e/staging-setup.ts",
  outputDir: "./test-results",
  workers: 1,
  forbidOnly: true,
  retries: 0,
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : [["list"]],
  timeout: 60_000,
  // A cloud server answers more slowly than one on this machine.
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL,
    browserName: "chromium",
    // Traces and videos would hold login links. This repository and its CI files are public.
    trace: "off",
    video: "off",
    screenshot: "off",
  },
  projects: [
    { name: "phone-375", use: { viewport: { width: 375, height: 812 }, hasTouch: true } },
    { name: "desktop-1920", use: { viewport: { width: 1920, height: 1080 } } },
  ],
});
