// Starts the built server in demo mode with a fresh, throwaway data directory.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = mkdtempSync(path.join(tmpdir(), "tcs-e2e-"));
const port = process.env.PORT ?? "4173";

const child = spawn(process.execPath, [path.join(root, "packages/server/dist/index.js")], {
  stdio: "inherit",
  env: {
    ...process.env,
    TCS_MODE: "local",
    TCS_DEMO_MODE: "true",
    TCS_DATA_DIR: dataDir,
    TCS_ADMIN_PASSWORD: "e2e-only-admin-password",
    TCS_WEB_DIST: path.join(root, "packages/web/dist"),
    TCS_COOKIE_SECURE: "false",
    TCS_PUBLIC_URL: `http://127.0.0.1:${port}`,
    HOST: "127.0.0.1",
    PORT: port,
  },
});

function cleanup() {
  rmSync(dataDir, { recursive: true, force: true });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => {
  cleanup();
  process.exit(code ?? 0);
});
