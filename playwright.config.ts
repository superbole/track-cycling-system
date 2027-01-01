import { defineConfig } from "@playwright/test";

/**
 * Viewport E2E checks for the officials pages (issue #333).
 * Starts the built server in demo mode with a throwaway data directory;
 * `e2e/global-setup.ts` seeds synthetic data through the API.
 * Run `npm run build` first (see CONTRIBUTING.md).
 */
const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./e2e/global-setup.ts",
  // Kept apart from e2e-results/ (auth state, seed, screenshots): Playwright clears outputDir.
  outputDir: "./test-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: BASE_URL,
    browserName: "chromium",
    storageState: "./e2e-results/.auth/state.json",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone-375", use: { viewport: { width: 375, height: 812 }, hasTouch: true } },
    { name: "desktop-1920", use: { viewport: { width: 1920, height: 1080 } } },
  ],
  webServer: {
    command: "node e2e/start-server.mjs",
    url: `${BASE_URL}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      E2E_BASE_URL: BASE_URL,
    },
  },
});
