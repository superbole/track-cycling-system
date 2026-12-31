import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "../..");
// Build into a temporary directory so the normal test run never wipes
// packages/web/dist (which `vite preview` or another process may be serving).
let distDir = "";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Reads width/height from the PNG signature + IHDR chunk; throws if not a PNG. */
function readPngSize(file) {
  const buf = readFileSync(file);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${file} is not a PNG`);
  }
  if (buf.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`${file} has no IHDR chunk`);
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function readManifest() {
  return JSON.parse(readFileSync(path.join(distDir, "manifest.webmanifest"), "utf8"));
}

describe("PWA production build output", () => {
  beforeAll(() => {
    distDir = mkdtempSync(path.join(os.tmpdir(), "tcs-web-dist-"));
    execSync("npm run build -w @tcs/shared", { cwd: repoRoot, stdio: "inherit" });
    execSync("npx tsc -p tsconfig.json --noEmit", { cwd: webRoot, stdio: "inherit" });
    execSync(`npx vite build --outDir "${distDir}" --emptyOutDir`, {
      cwd: webRoot,
      stdio: "inherit",
    });
  }, 180_000);

  afterAll(() => {
    if (distDir) rmSync(distDir, { recursive: true, force: true });
  });

  it("emits sw.js and manifest.webmanifest", () => {
    expect(existsSync(path.join(distDir, "sw.js"))).toBe(true);
    expect(existsSync(path.join(distDir, "manifest.webmanifest"))).toBe(true);
  });

  it("lists required PNG icons and ships the files", () => {
    const icons = readManifest().icons ?? [];
    const png192 = icons.find(
      (i) =>
        i.type === "image/png" &&
        i.sizes === "192x192" &&
        i.purpose === "any" &&
        String(i.src).includes("192"),
    );
    const png512 = icons.find(
      (i) =>
        i.type === "image/png" &&
        i.sizes === "512x512" &&
        i.purpose === "any" &&
        String(i.src).includes("512") &&
        !String(i.src).includes("maskable"),
    );
    const maskable = icons.find(
      (i) => i.type === "image/png" && i.sizes === "512x512" && i.purpose === "maskable",
    );

    expect(png192).toBeDefined();
    expect(png512).toBeDefined();
    expect(maskable).toBeDefined();

    for (const icon of [png192, png512, maskable]) {
      const file = path.join(distDir, icon.src.replace(/^\//, ""));
      expect(existsSync(file), `missing ${icon.src}`).toBe(true);
      const [w, h] = icon.sizes.split("x").map(Number);
      expect(readPngSize(file), `${icon.src} pixel size vs manifest sizes`).toEqual({
        width: w,
        height: h,
      });
    }
  });

  it("denylists /api navigation in the service worker", () => {
    // Behavioural check: pull the regex literal(s) out of the `denylist:[...]`
    // array and run them against real paths, instead of matching one minified
    // serialization. Fallback if Workbox stops emitting regex literals: assert
    // only on the manifest and precache list (index.html precached, no /api).
    const sw = readFileSync(path.join(distDir, "sw.js"), "utf8");
    const list = /denylist:\s*\[([^\]]*(?:\][^\]]*?)*?)\]\s*[,})]/.exec(sw);
    expect(list, "sw.js has no navigation denylist").not.toBeNull();
    const patterns = [...list[1].matchAll(/\/((?:\\.|[^/\\])+)\/([a-z]*)/g)].map(
      (m) => new RegExp(m[1], m[2]),
    );
    expect(patterns.length).toBeGreaterThan(0);
    const blocked = (p) => patterns.some((re) => re.test(p));
    expect(blocked("/api")).toBe(true);
    expect(blocked("/api/v1/health")).toBe(true);
    expect(blocked("/")).toBe(false);
    expect(blocked("/riders")).toBe(false);
  });
});
