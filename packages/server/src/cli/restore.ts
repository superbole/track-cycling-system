import path from "node:path";
import { resolveDataPaths, restoreFromBackup } from "../db/index.js";

async function main(): Promise<void> {
  const bundleArg = process.argv[2];
  if (!bundleArg) {
    console.error("Usage: npm run restore -- <backup-bundle-path>");
    process.exitCode = 1;
    return;
  }

  const paths = resolveDataPaths();
  const bundlePath = path.resolve(bundleArg);
  const result = await restoreFromBackup({ paths, bundlePath });

  console.log(`Restored from ${result.bundlePath}`);
  if (result.serverStopped) {
    console.log("Stopped the running server before swapping the database.");
  }
  if (result.preRestoreBackupPath) {
    console.log(`Pre-restore backup saved at ${result.preRestoreBackupPath}`);
  }
  if (result.damagedDatabasePath) {
    console.warn(`Previous database was unreadable; kept at ${result.damagedDatabasePath}`);
  }
  console.log(`Carried revocations: ${result.carriedRevocations}`);

  if (result.needsTokenReview) {
    console.warn(
      "Previous database did not hold this meeting's tokens. Review active tokens before officials log in:",
    );
    for (const token of result.activeTokens) {
      console.warn(
        `- ${token.id} meeting=${token.meeting_id} official=${token.official_id} issued=${token.issued_at} expires=${token.expires_at}`,
      );
    }
    if (result.activeTokens.length === 0) {
      console.warn("- (none)");
    }
  }

  console.log("Restart the server process to continue.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
