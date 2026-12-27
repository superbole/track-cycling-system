import type { KeyObject } from "node:crypto";
import type { SqliteDatabase } from "./db/open.js";

export function logMissingAuthConfiguration(options: {
  db?: SqliteDatabase;
  sessionSecret?: string | undefined;
  qrPublicKey?: KeyObject | undefined;
  log?: (message: string) => void;
}): string | undefined {
  if (!options.db) {
    return undefined;
  }
  const missing: string[] = [];
  if (!options.sessionSecret) {
    missing.push("sessionSecret");
  }
  if (!options.qrPublicKey) {
    missing.push("qrPublicKey");
  }
  if (missing.length === 0) {
    return undefined;
  }
  const message =
    `WARNING: Database supplied to buildApp but auth configuration is incomplete ` +
    `(${missing.join(", ")}). Auth routes were not registered.`;
  (options.log ?? console.warn)(message);
  return message;
}
