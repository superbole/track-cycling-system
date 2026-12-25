export {
  clearSessionCookie,
  readSignedSessionId,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionCookieValue,
  verifySessionCookieValue,
} from "./cookie.js";
export { createFailOnlyRateLimiter } from "./fail-rate-limit.js";
export { ensureQrSigningKey, loadQrSigningKey, type QrSigningKeyPair } from "./keys.js";
export { loginWithQrToken } from "./login.js";
export {
  createMeeting,
  createOfficialWithRoles,
  setOfficialRoles,
  type MeetingRow,
  type OfficialRow,
  type SetOfficialRolesOptions,
} from "./meetings.js";
export { buildQrLoginUrl, extractTokenFromLoginUrl, isTokenOnlyInFragment } from "./qr-url.js";
export { isSystemAdmin, requireSystemAdmin } from "./require-system-admin.js";
export { createResolveAuth, sessionOrIpKey } from "./resolve.js";
export { registerAuthRoutes, type RegisterAuthRoutesOptions } from "./routes.js";
export {
  buildAuthMeResponse,
  countActiveSessionsForToken,
  createOfficialSession,
  createSystemAdminSession,
  endSession,
  endSessionsForToken,
  resolveAuthFromSessionId,
} from "./sessions.js";
export {
  signQrToken,
  verifyQrTokenJws,
  QR_TOKEN_ISSUER,
  type QrTokenClaims,
} from "./token-crypto.js";
export {
  getQrToken,
  issueQrToken,
  reissueQrToken,
  revokeQrToken,
  type QrTokenRecord,
} from "./tokens.js";
export type { RequestAuth, ResolveAuth } from "./types.js";
