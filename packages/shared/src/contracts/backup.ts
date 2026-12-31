import { z } from "zod";

/** Why the System Admin is warned about the second-disk backup (SPEC.md 2.3, 2.4). */
export const BackupWarningCodeSchema = z.enum([
  "secondary_unset",
  "secondary_missing",
  "secondary_copy_failed",
  "secondary_same_disk",
  "backup_failed",
]);

export type BackupWarningCode = z.infer<typeof BackupWarningCodeSchema>;

export const BackupWarningSchema = z.object({
  code: BackupWarningCodeSchema,
  message: z.string().min(1),
});

export type BackupWarning = z.infer<typeof BackupWarningSchema>;

/** GET /api/v1/admin/backup/status (System Admin only). */
export const BackupStatusResponseSchema = z.object({
  /** Empty when backups are reaching the second disk. */
  warnings: z.array(BackupWarningSchema),
  /** UTC ISO time of the last backup since the server started, or null. */
  lastBackupAt: z.string().nullable(),
  /** UTC ISO time of the last backup copied to TCS_BACKUP_DIR since start, or null. */
  lastSecondaryCopyAt: z.string().nullable(),
});

export type BackupStatusResponse = z.infer<typeof BackupStatusResponseSchema>;
