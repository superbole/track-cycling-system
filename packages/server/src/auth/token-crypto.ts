import type { KeyObject } from "node:crypto";
import { SignJWT, jwtVerify, errors as joseErrors } from "jose";
import { isOfficialRole, type OfficialRole } from "@tcs/shared";

export const QR_TOKEN_ISSUER = "tcs";

export type QrTokenClaims = {
  jti: string;
  mid: string;
  roles: OfficialRole[];
  name?: string;
  iat: number;
  exp: number;
  iss: string;
};

export type SignQrTokenInput = {
  tokenId: string;
  meetingId: string;
  roles: readonly OfficialRole[];
  name?: string | null;
  issuedAt: Date;
  expiresAt: Date;
};

export type VerifyQrTokenResult =
  | { ok: true; claims: QrTokenClaims }
  | { ok: false; reason: "malformed" | "tampered" | "expired" };

function normalizeRoles(value: unknown): OfficialRole[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const roles: OfficialRole[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !isOfficialRole(entry)) {
      return null;
    }
    if (!roles.includes(entry)) {
      roles.push(entry);
    }
  }
  return roles.length > 0 ? roles : null;
}

/** Create a compact Ed25519 JWS (SPEC.md 5.2). */
export async function signQrToken(
  privateKey: KeyObject,
  input: SignQrTokenInput,
): Promise<string> {
  const jwt = new SignJWT({
    mid: input.meetingId,
    roles: [...input.roles],
    ...(input.name ? { name: input.name } : {}),
  })
    .setProtectedHeader({ alg: "EdDSA" })
    .setIssuer(QR_TOKEN_ISSUER)
    .setJti(input.tokenId)
    .setIssuedAt(input.issuedAt)
    .setExpirationTime(input.expiresAt);

  return jwt.sign(privateKey);
}

/** Verify signature, issuer, expiry and claim shape. Does not check the DB. */
export async function verifyQrTokenJws(
  publicKey: KeyObject,
  token: string,
): Promise<VerifyQrTokenResult> {
  try {
    const { payload } = await jwtVerify(token, publicKey, {
      issuer: QR_TOKEN_ISSUER,
      algorithms: ["EdDSA"],
      clockTolerance: 0,
    });

    if (typeof payload.jti !== "string" || payload.jti.length === 0) {
      return { ok: false, reason: "malformed" };
    }
    if (typeof payload.mid !== "string" || payload.mid.length === 0) {
      return { ok: false, reason: "malformed" };
    }
    if (typeof payload.iat !== "number" || typeof payload.exp !== "number") {
      return { ok: false, reason: "malformed" };
    }

    const roles = normalizeRoles(payload.roles);
    if (!roles) {
      return { ok: false, reason: "malformed" };
    }

    const name =
      payload.name === undefined || payload.name === null
        ? undefined
        : typeof payload.name === "string"
          ? payload.name
          : null;
    if (name === null) {
      return { ok: false, reason: "malformed" };
    }

    return {
      ok: true,
      claims: {
        jti: payload.jti,
        mid: payload.mid,
        roles,
        ...(name !== undefined ? { name } : {}),
        iat: payload.iat,
        exp: payload.exp,
        iss: QR_TOKEN_ISSUER,
      },
    };
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) {
      return { ok: false, reason: "expired" };
    }
    if (
      error instanceof joseErrors.JWSSignatureVerificationFailed ||
      error instanceof joseErrors.JWTClaimValidationFailed
    ) {
      return { ok: false, reason: "tampered" };
    }
    return { ok: false, reason: "malformed" };
  }
}
