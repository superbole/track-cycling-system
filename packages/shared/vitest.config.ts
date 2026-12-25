import { defineConfig } from "vitest/config";

/**
 * Core coverage floor (issue #68 / SPEC.md 8.5, 9.3).
 * Includes scoring when that module lands (#66); the glob is a no-op until then.
 */
const CORE_COVERAGE_INCLUDE = ["src/permissions.ts", "src/scoring/**/*.ts"];

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: CORE_COVERAGE_INCLUDE,
      exclude: ["**/*.test.ts", "**/index.ts", "**/types.ts"],
      // Count every included file even if a suite does not import it yet.
      all: true,
      thresholds: {
        // Aggregate floor for permissions (+ scoring when present).
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
