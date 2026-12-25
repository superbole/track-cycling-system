import path from "node:path";
import { requestOrRestore, resolveDataPaths, type RestoreResult } from "../db/index.js";

function printResult(result: RestoreResult, handledBy: string): void {
  console.log(`Restored from ${result.bundlePath}`);
  if (handledBy === "server") {
    console.log("The running server applied the restore.");
  } else if (handledBy === "startup") {
    console.log("Restore was applied on server start.");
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

  if (handledBy !== "server") {
    console.log("Start the server process to continue.");
  }
}

async function main(): Promise<void> {
  const bundleArg = process.argv[2];
  if (!bundleArg) {
    console.error("Usage: npm run restore -- <backup-bundle-path>");
    process.exitCode = 1;
    return;
  }

  const paths = resolveDataPaths();
  const outcome = await requestOrRestore(paths, path.resolve(bundleArg));
  if (outcome.status === "error") {
    console.error(outcome.message);
    process.exitCode = 1;
    return;
  }
  printResult(outcome.result, outcome.handledBy);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
