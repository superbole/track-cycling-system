import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Resolve `docs/sample-entries.csv` in dev monorepo and in the production image.
 */
export function resolveSampleEntriesCsvPath(): string {
  const fromEnv = process.env.TCS_SAMPLE_ENTRIES_CSV;
  if (fromEnv) {
    if (!existsSync(fromEnv)) {
      throw new Error(`TCS_SAMPLE_ENTRIES_CSV is set but the file does not exist: ${fromEnv}`);
    }
    return fromEnv;
  }

  const cwdDoc = path.join(process.cwd(), "docs", "sample-entries.csv");
  if (existsSync(cwdDoc)) {
    return cwdDoc;
  }

  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const monorepoDoc = path.resolve(moduleDir, "../../../../docs/sample-entries.csv");
  if (existsSync(monorepoDoc)) {
    return monorepoDoc;
  }

  return cwdDoc;
}

/** Fail fast at startup when the sample CSV is missing (issue #163). */
export function assertSampleEntriesCsvAvailable(): void {
  const filePath = resolveSampleEntriesCsvPath();
  if (!existsSync(filePath)) {
    const hint = process.env.TCS_SAMPLE_ENTRIES_CSV
      ? `TCS_SAMPLE_ENTRIES_CSV=${process.env.TCS_SAMPLE_ENTRIES_CSV}`
      : "default docs/sample-entries.csv";
    throw new Error(`Sample entries CSV not found (${hint}).`);
  }
}
