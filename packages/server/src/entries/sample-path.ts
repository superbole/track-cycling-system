import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Resolve `docs/sample-entries.csv` in dev monorepo and in the production image.
 */
export function resolveSampleEntriesCsvPath(): string {
  const fromEnv = process.env.TCS_SAMPLE_ENTRIES_CSV;
  if (fromEnv && existsSync(fromEnv)) {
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
