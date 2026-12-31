/** Tokens per-meeting branding may override. Officials' screens never read these (#271). */
export const LIVE_THEME_TOKENS = [
  "--live-bg",
  "--live-ink",
  "--live-accent",
  "--live-font-family",
] as const;

export type LiveThemeToken = (typeof LIVE_THEME_TOKENS)[number];

/** Keeps only allowed tokens with safe values; anything else is dropped. */
export function sanitizeLiveTheme(
  input: Record<string, string>,
): Partial<Record<LiveThemeToken, string>> {
  const out: Partial<Record<LiveThemeToken, string>> = {};
  for (const token of LIVE_THEME_TOKENS) {
    const value = input[token];
    if (
      typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= 120 &&
      !/[;{}<>\\@]|\/\*|url\(|expression\(|image-set\(/i.test(value)
    ) {
      out[token] = value;
    }
  }
  return out;
}

export function applyLiveTheme(element: HTMLElement, input: Record<string, string>): void {
  for (const [token, value] of Object.entries(sanitizeLiveTheme(input))) {
    element.style.setProperty(token, value);
  }
}
