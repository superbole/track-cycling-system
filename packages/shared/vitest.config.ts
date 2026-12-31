import { defineConfig } from "vitest/config";

/**
 * Critical-module coverage gates (issues #68, #82 / SPEC.md 5.6, 8.5).
 * Per-path thresholds; everything else is uncapped.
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
      thresholds: {
        "src/scoring/**/*.ts": { lines: 90, branches: 90 },
        "src/permissions.ts": { lines: 90, branches: 90 },
      },
    },
  },
});
