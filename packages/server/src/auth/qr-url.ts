/**
 * Build the login URL encoded into a QR code (SPEC.md 5.2).
 * The token is placed in the URL fragment so it never appears in server
 * access logs, proxy logs, or Referer headers.
 */
export function buildQrLoginUrl(publicUrl: string, token: string): string {
  const base = publicUrl.trim().replace(/\/+$/, "");
  if (!base) {
    throw new Error("TCS_PUBLIC_URL is required to build a QR login URL");
  }
  if (base.includes("#") || base.includes("?")) {
    throw new Error("TCS_PUBLIC_URL must not include a query string or fragment");
  }

  // Fragment only — never put the token in query parameters.
  return `${base}/login#t=${encodeURIComponent(token)}`;
}

/** Extract the QR token from a login URL fragment (client-side helper). */
export function extractTokenFromLoginUrl(url: string): string | null {
  const hashIndex = url.indexOf("#");
  if (hashIndex < 0) {
    return null;
  }
  const fragment = url.slice(hashIndex + 1);
  const params = new URLSearchParams(fragment);
  const token = params.get("t");
  return token && token.length > 0 ? token : null;
}

/** True when the token appears only in the fragment, never as a query param. */
export function isTokenOnlyInFragment(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has("t")) {
      return false;
    }
    return extractTokenFromLoginUrl(url) !== null;
  } catch {
    return false;
  }
}
