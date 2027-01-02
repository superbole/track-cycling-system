/// <reference types="node" />
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sanitizeLiveTheme } from "./lib/liveTheme";

function tokens(): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of themeCss.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)) map.set(m[1]!, m[2]!.trim());
  return map;
}

function resolve(value: string, map: Map<string, string>): string {
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  return ref ? resolve(map.get(ref[1]!)!, map) : value;
}

function lum(hex: string): number {
  const h = hex.slice(1, 7);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const themeCss = readFileSync("src/theme.css", "utf8");
const stylesCss = readFileSync("src/styles.css", "utf8");

describe("theme tokens", () => {
  it("styles.css has no hard-coded colours", () => {
    expect(stylesCss.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)).toBeNull();
  });

  it("spacing in styles.css uses a token wherever one has that value (#358)", () => {
    const sizes = new Map(
      [...tokens()]
        .filter(([name]) => /^--space-\d$/.test(name))
        .map(([name, size]) => [size, name]),
    );
    expect(sizes.size).toBe(6);
    const spacing = /^\s*(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?:([^;]*);/gm;
    const literals = [...stylesCss.matchAll(spacing)].flatMap(
      (m) => m[1]!.match(/(?<![\w.-])[\d.]+rem\b/g) ?? [],
    );
    for (const size of literals)
      expect(sizes.get(size), `use var(${sizes.get(size)})`).toBeUndefined();
  });

  it("every var() used in styles.css is defined", () => {
    const map = tokens();
    const used = new Set([...stylesCss.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    for (const name of used) expect(map.has(name), name).toBe(true);
  });

  const pairs: Array<[string, string]> = [
    ["--ink", "--bg"],
    ["--ink", "--surface-solid"],
    ["--muted", "--bg"],
    ["--muted", "--surface-solid"],
    ["--brand", "--bg"],
    ["--brand", "--surface-solid"],
    ["--text-subtle", "--surface-solid"],
    ["--text-subtle", "--surface-soft"],
    ["--text-subtle", "--bg"],
    ["--text-subtle-strong", "--surface-muted"],
    ["--text-on-brand", "--brand"],
    ["--text-on-danger", "--danger"],
    ["--text-ok", "--surface-ok"],
    ["--text-danger", "--surface-danger-soft"],
    ["--text-danger-strong", "--surface-danger"],
    ["--text-info", "--surface-info"],
    ["--text-warn", "--surface-solid"],
    ["--error", "--surface-solid"],
    ["--ok", "--surface-solid"],
    ["--live-ink", "--live-bg"],
    ["--live-ink", "--live-surface"],
    ["--live-muted", "--live-bg"],
    ["--live-muted", "--live-surface"],
    ["--live-provisional-ink", "--live-provisional-bg"],
    ["--live-official-ink", "--live-official-bg"],
    ["--live-corrected-ink", "--live-corrected-bg"],
    ["--live-cancelled-ink", "--live-cancelled-bg"],
    ["--live-record-ink", "--live-record-bg"],
  ];
  it.each(pairs)("%s on %s meets WCAG AA (4.5:1)", (fg, bg) => {
    const map = tokens();
    expect(ratio(resolve(map.get(fg)!, map), resolve(map.get(bg)!, map))).toBeGreaterThanOrEqual(
      4.5,
    );
  });
});

describe("static brand colours", () => {
  // index.html and the PWA manifest cannot read CSS variables, so a test keeps them equal to --brand.
  const brand = tokens().get("--brand")!.toLowerCase();
  const indexHtml = readFileSync("index.html", "utf8");
  const viteConfig = readFileSync("vite.config.ts", "utf8");

  function manifestColour(key: string): string | undefined {
    return new RegExp(`${key}:\\s*"(#[0-9a-fA-F]{6})"`).exec(viteConfig)?.[1]?.toLowerCase();
  }

  it("theme-color in index.html equals --brand", () => {
    const m = /<meta\s+name="theme-color"\s+content="(#[0-9a-fA-F]{6})"/.exec(indexHtml);
    expect(m?.[1]?.toLowerCase()).toBe(brand);
  });

  it.each(["theme_color", "background_color"])("manifest %s equals --brand", (key) => {
    expect(manifestColour(key)).toBe(brand);
  });
});

describe("static icon colours (#409)", () => {
  // Icons cannot read CSS variables either. After a --brand change, edit both SVGs and run
  // `node scripts/generate-icons.mjs` in packages/web.
  const brand = tokens().get("--brand")!.toLowerCase();

  it.each(["public/favicon.svg", "public/icons/icon.svg"])(
    "%s background equals --brand",
    (file) => {
      const background = /<rect\b[^>]*\bfill="(#[0-9a-fA-F]{6})"/.exec(readFileSync(file, "utf8"));
      expect(background?.[1]?.toLowerCase()).toBe(brand);
    },
  );

  it.each(["icon-192", "icon-512", "icon-maskable-512"])(
    "%s.png background equals --brand",
    async (name) => {
      const { data } = await sharp(`public/icons/${name}.png`)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const corner = [...data.subarray(0, 3)].map((c) => c.toString(16).padStart(2, "0")).join("");
      expect(`#${corner}`).toBe(brand);
    },
  );
});

describe("live theme overrides", () => {
  it("drops tokens outside the live set and unsafe values", () => {
    expect(
      sanitizeLiveTheme({ "--live-bg": "#123456", "--ink": "red", "--live-accent": "url(x)" }),
    ).toEqual({ "--live-bg": "#123456" });
  });

  it("keeps a safe font family and rejects injection, comments, empty and long values", () => {
    expect(sanitizeLiveTheme({ "--live-font-family": '"Oswald", sans-serif' })).toEqual({
      "--live-font-family": '"Oswald", sans-serif',
    });
    const bads = ["red; color: blue", "red /* x */", "@import 'x'", "", "  ", "a".repeat(121)];
    for (const bad of bads) {
      expect(sanitizeLiveTheme({ "--live-ink": bad }), bad).toEqual({});
    }
  });
});
