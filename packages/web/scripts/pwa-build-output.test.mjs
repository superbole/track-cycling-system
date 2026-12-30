import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webRoot, "../..");
const distDir = path.join(webRoot, "dist");

function readManifest() {
  return JSON.parse(readFileSync(path.join(distDir, "manifest.webmanifest"), "utf8"));
}

describe("PWA production build output", () => {
  beforeAll(() => {
    execSync("npm run build -w @tcs/shared", { cwd: repoRoot, stdio: "inherit" });
    execSync("npm run build", { cwd: webRoot, stdio: "inherit" });
  }, 180_000);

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
      (i) =>
        i.type === "image/png" &&
        i.sizes === "512x512" &&
        i.purpose === "maskable",
    );

    expect(png192).toBeDefined();
    expect(png512).toBeDefined();
    expect(maskable).toBeDefined();

    for (const icon of [png192, png512, maskable]) {
      const file = path.join(distDir, icon.src.replace(/^\//, ""));
      expect(existsSync(file), `missing ${icon.src}`).toBe(true);
    }
  });

  it("denylists /api navigation in the service worker", () => {
    const sw = readFileSync(path.join(distDir, "sw.js"), "utf8");
    expect(sw.includes("denylist:")).toBe(true);
    expect(sw.includes("api(?:\\/|$)")).toBe(true);
  });
});