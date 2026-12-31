import { defineConfig } from "vitest/config";

/**
 * Critical-module coverage gates (issue #82 / SPEC.md 5.6, 8.3).
 * Per-directory branch/line thresholds; the rest of the server is uncapped.
 */
const CORE_COVERAGE_INCLUDE = [
  "src/rbac/**/*.ts",
  "src/audit/**/*.ts",
  "src/auth/**/*.ts",
  "src/db/**/*.ts",
];

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["src/vitest.setup.ts"],
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: CORE_COVERAGE_INCLUDE,
      exclude: ["**/*.test.ts", "**/index.ts", "**/types.ts"],
      // Floors sit just under current coverage (issue #82). Targets: auth/rbac
      // 90% branches, audit/db 85%. Raise each floor as tests land; never lower.
      thresholds: {
        "src/auth/**/*.ts": { lines: 90, branches: 84 },
        "src/rbac/**/*.ts": { lines: 90, branches: 86 },
        "src/audit/**/*.ts": { lines: 85, branches: 85 },
        "src/db/**/*.ts": { lines: 80, branches: 70 },
      },
    },
  },
});
