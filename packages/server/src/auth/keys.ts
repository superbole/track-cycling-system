import { existsSync, readFileSync } from "node:fs";
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import type { DataPaths } from "../db/paths.js";
import { writeSecretFile } from "../db/secrets.js";

export type QrSigningKeyPair = {
  privateKey: KeyObject;
  publicKey: KeyObject;
  privateKeyPem: string;
};

/**
 * Load or generate the Ed25519 QR signing key (SPEC.md 5.2).
 * Stored under the data directory with mode 600.
 */
export function ensureQrSigningKey(paths: DataPaths): QrSigningKeyPair {
  if (!existsSync(paths.qrSigningKeyPath)) {
    const generated = generateKeyPairSync("ed25519");
    const privateKeyPem = generated.privateKey.export({
      type: "pkcs8",
      format: "pem",
    });
    writeSecretFile(paths.qrSigningKeyPath, privateKeyPem);
  }

  return loadQrSigningKey(paths);
}

/** Replace the QR signing key with a freshly generated one (restore --new-key). */
export function replaceQrSigningKey(paths: DataPaths): void {
  const generated = generateKeyPairSync("ed25519");
  const privateKeyPem = generated.privateKey.export({ type: "pkcs8", format: "pem" });
  writeSecretFile(paths.qrSigningKeyPath, privateKeyPem);
}

/** Read an existing QR signing key; throws if missing or invalid. */
export function loadQrSigningKey(paths: DataPaths): QrSigningKeyPair {
  const privateKeyPem = readFileSync(paths.qrSigningKeyPath, "utf8");
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw new Error("QR signing key must be an Ed25519 private key");
  }
  const publicKey = createPublicKey(privateKey);
  return { privateKey, publicKey, privateKeyPem };
}
