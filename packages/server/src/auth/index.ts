export { loginSystemAdmin } from "./admin-login.js";
export { registerAdminRoutes, type RegisterAdminRoutesOptions } from "./admin-routes.js";
export {
  clearSessionCookie,
  readSignedSessionId,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionCookieValue,
  verifySessionCookieValue,
} from "./cookie.js";
export { switchDemoRole } from "./demo.js";
export { createFailOnlyRateLimiter } from "./fail-rate-limit.js";
export { ensureQrSigningKey, loadQrSigningKey, type QrSigningKeyPair } from "./keys.js";
export { loginWithQrToken } from "./login.js";
export {
  applyMeetingUpdate,
  createMeeting,
  createOfficialWithRoles,
  backfillLiveScreenOfficials,
  ensureLiveScreenOfficial,
  getMeetingById,
  isMeetingRailsOnlyPatch,
  patchOfficial,
  type PatchOfficialInput,
  MeetingUpdateError,
  publishMeeting,
  PublishMeetingError,
  setOfficialRoles,
  type MeetingRow,
  type MeetingUpdateErrorCode,
  type OfficialRow,
  type SetOfficialRolesOptions,
} from "./meetings.js";
export {
  adminPasswordsEqual,
  createAdminPasswordVerifier,
  type AdminPasswordVerifier,
} from "./password.js";
export { buildQrLoginUrl, extractTokenFromLoginUrl, isTokenOnlyInFragment } from "./qr-url.js";
export { renderQrSvg } from "./qr-svg.js";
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
  readSessionDemoRole,
  resolveAuthFromSessionId,
  setSessionDemoRole,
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
  materializeActiveQrToken,
  mintSlotCodes,
  reissueQrToken,
  revokeQrToken,
  type QrTokenRecord,
} from "./tokens.js";
export type { RequestAuth, ResolveAuth } from "./types.js";
