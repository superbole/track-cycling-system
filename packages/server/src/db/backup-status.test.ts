import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BackupStatusResponseSchema } from "@tcs/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createBackup } from "./backup.js";
import { createBackupStatusTracker } from "./backup-status.js";
import { initDatabase } from "./init.js";
import { resolveDataPaths } from "./paths.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tcs-backup-status-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("createBackupStatusTracker", () => {
  it("warns at startup when TCS_BACKUP_DIR is unset in local mode", () => {
    const paths = resolveDataPaths({ TCS_DATA_DIR: makeTempDir(), TCS_MODE: "local" });
    const status = createBackupStatusTracker(paths).get();
    expect(() => BackupStatusResponseSchema.parse(status)).not.toThrow();
    expect(status.warnings.map((w) => w.code)).toEqual(["secondary_unset"]);
    expect(status.lastBackupAt).toBeNull();
  });

  it("does not warn in cloud mode without TCS_BACKUP_DIR", () => {
    const paths = resolveDataPaths({
      TCS_DATA_DIR: makeTempDir(),
      TCS_MODE: "cloud",
      TCS_PUBLIC_URL: "https://tcs.example.local",
    });
    expect(createBackupStatusTracker(paths).get().warnings).toEqual([]);
  });

  it("warns at startup when the second disk path does not exist", () => {
    const root = makeTempDir();
    const paths = resolveDataPaths({
      TCS_DATA_DIR: root,
      TCS_MODE: "local",
      TCS_BACKUP_DIR: path.join(root, "not-mounted"),
    });
    expect(
      createBackupStatusTracker(paths)
        .get()
        .warnings.map((w) => w.code),
    ).toEqual(["secondary_missing"]);
  });

  it("clears the warning once a backup reaches the second disk, and returns it when the disk disappears", async () => {
    const root = makeTempDir();
    const secondary = makeTempDir();
    const env = { TCS_DATA_DIR: root, TCS_MODE: "local", TCS_BACKUP_DIR: secondary };
    const paths = resolveDataPaths(env);
    const { db } = await initDatabase({ paths, env });
    const times = [new Date("2030-01-01T10:00:00.000Z"), new Date("2030-01-01T10:15:00.000Z")];
    let call = 0;
    const tracker = createBackupStatusTracker(paths, () => times[call++]!);

    try {
      const ok = await createBackup({ paths, db, now: times[0]! });
      tracker.recordBackup(ok);
      const afterOk = tracker.get();
      expect(afterOk.lastSecondaryCopyAt).toBe("2030-01-01T10:00:00.000Z");
      // Data and backup dirs share a disk in CI temp dirs; that case warns by design.
      expect(afterOk.warnings.every((w) => w.code === "secondary_same_disk")).toBe(true);

      rmSync(secondary, { recursive: true, force: true });
      const bad = await createBackup({ paths, db, now: times[1]! });
      tracker.recordBackup(bad);
      expect(tracker.get().warnings.map((w) => w.code)).toEqual(["secondary_missing"]);
      expect(tracker.get().lastSecondaryCopyAt).toBe("2030-01-01T10:00:00.000Z");
    } finally {
      db.close();
    }
  });

  it("reports a failed automatic backup", () => {
    const paths = resolveDataPaths({ TCS_DATA_DIR: makeTempDir(), TCS_MODE: "cloud" });
    const tracker = createBackupStatusTracker(paths);
    tracker.recordFailure(new Error("disk full"));
    const [warning] = tracker.get().warnings;
    expect(warning).toMatchObject({ code: "backup_failed" });
    expect(warning?.message).toContain("disk full");
  });
});
