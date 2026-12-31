import path from "node:path";
import { createInterface } from "node:readline/promises";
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
  if (result.newKey) {
    console.warn(
      "NEW SIGNING KEY: every old QR code and session is now invalid. Issue a new QR code for every official, then run a fresh backup so the second disk holds the new keys.",
    );
    if (process.env.TCS_SESSION_SECRET?.trim()) {
      console.warn(
        "TCS_SESSION_SECRET is set and overrides the stored session secret at start. Change that value too, or old sessions stay valid.",
      );
    }
  }
  console.log(`Carried revocations: ${result.carriedRevocations}`);

  console.warn("Review active tokens before officials log in:");
  for (const token of result.activeTokens) {
    const name = token.person_name ?? "(unnamed)";
    const roles = token.roles.length > 0 ? token.roles.join(",") : "(no roles)";
    console.warn(
      `- ${token.id} name=${name} roles=${roles} meeting=${token.meeting_id} official=${token.official_id} issued=${token.issued_at} expires=${token.expires_at}`,
    );
  }
  if (result.activeTokens.length === 0) {
    console.warn("- (none)");
  }

  if (handledBy !== "server") {
    console.log("Start the server process to continue.");
  }
}

const NEW_KEY_PHRASE = "new key";

async function confirmNewKey(assumeYes: boolean): Promise<boolean> {
  if (assumeYes) {
    return true;
  }
  if (!process.stdin.isTTY) {
    return false;
  }
  console.warn(
    "--new-key replaces the QR signing key and session secret. Every printed QR code and every session stops working.",
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`Type "${NEW_KEY_PHRASE}" to continue: `);
    return answer.trim().toLowerCase() === NEW_KEY_PHRASE;
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const newKey = args.includes("--new-key");
  const assumeYes = args.includes("--yes");
  const bundleArg = args.find((arg) => !arg.startsWith("--"));
  if (!bundleArg) {
    console.error("Usage: npm run restore -- <backup-bundle-path> [--new-key [--yes]]");
    process.exitCode = 1;
    return;
  }

  if (newKey && !(await confirmNewKey(assumeYes))) {
    console.error("Restore with --new-key needs confirmation: type the phrase, or pass --yes.");
    process.exitCode = 1;
    return;
  }

  const paths = resolveDataPaths();
  const outcome = await requestOrRestore(paths, path.resolve(bundleArg), undefined, { newKey });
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
