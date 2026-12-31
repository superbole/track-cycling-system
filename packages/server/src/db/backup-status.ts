import { existsSync } from "node:fs";
import type { BackupStatusResponse, BackupWarning } from "@tcs/shared";
import type { BackupResult } from "./backup.js";
import { SECONDARY_UNSET_WARNING } from "./backup.js";
import type { DataPaths } from "./paths.js";

export type BackupStatusTracker = {
  recordBackup: (result: BackupResult) => void;
  recordFailure: (error: unknown) => void;
  get: () => BackupStatusResponse;
};

function startupWarning(paths: DataPaths): BackupWarning | undefined {
  if (!paths.secondaryBackupDir) {
    return paths.mode === "local"
      ? { code: "secondary_unset", message: SECONDARY_UNSET_WARNING }
      : undefined;
  }
  if (!existsSync(paths.secondaryBackupDir)) {
    return {
      code: "secondary_missing",
      message: `TCS_BACKUP_DIR is missing (${paths.secondaryBackupDir}); not creating it. Plug in the second disk or USB drive.`,
    };
  }
  return undefined;
}

/**
 * In-memory view of backup health for the System Admin (resets on restart).
 * Starts from a config/path check so a missing disk shows before the first backup.
 */
export function createBackupStatusTracker(
  paths: DataPaths,
  now: () => Date = () => new Date(),
): BackupStatusTracker {
  let warning = startupWarning(paths);
  let failure: BackupWarning | undefined;
  let lastBackupAt: string | null = null;
  let lastSecondaryCopyAt: string | null = null;

  return {
    recordBackup(result) {
      failure = undefined;
      lastBackupAt = now().toISOString();
      if (result.secondaryPath) {
        lastSecondaryCopyAt = lastBackupAt;
      }
      warning =
        result.secondaryWarning && result.secondaryWarningCode
          ? { code: result.secondaryWarningCode, message: result.secondaryWarning }
          : undefined;
    },
    recordFailure(error) {
      const detail = error instanceof Error ? error.message : String(error);
      failure = { code: "backup_failed", message: `Automatic backup failed: ${detail}` };
    },
    get() {
      return {
        warnings: [...(failure ? [failure] : []), ...(warning ? [warning] : [])],
        lastBackupAt,
        lastSecondaryCopyAt,
      };
    },
  };
}
