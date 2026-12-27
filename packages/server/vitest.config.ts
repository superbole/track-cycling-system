import { defineConfig } from "vitest/config";

/**
 * Core coverage floor (issue #68 / SPEC.md 5.6, 8.3).
 * Includes audit when that module lands (#65); the glob is a no-op until then.
 */
const CORE_COVERAGE_INCLUDE = ["src/rbac/**/*.ts", "src/audit/**/*.ts", "src/auth/**/*.ts"];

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
      // Count every included file even if a suite does not import it yet.
      all: true,
      thresholds: {
        // Aggregate floor for RBAC (+ audit when present).
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
