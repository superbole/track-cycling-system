import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("npm scripts on any system (#107)", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(serverDir, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };

  it("use no Unix-only shell syntax", () => {
    for (const name of ["dev", "start", "backup", "restore"]) {
      expect(scripts[name], name).toContain("--import ./local-data-dir.mjs");
      // `VAR=value command`, `$VAR` and single quotes do not work in the Windows command prompt.
      expect(scripts[name], name).not.toMatch(/^\w+=|\$|'/);
    }
  });

  it.each([
    ["unset", undefined, "./data"],
    ["empty", "", "./data"],
    ["set", "/somewhere/else", "/somewhere/else"],
  ])("data directory when TCS_DATA_DIR is %s", (_what, value, expected) => {
    const env = { ...process.env };
    delete env.TCS_DATA_DIR;
    const output = execFileSync(
      process.execPath,
      ["--import", "./local-data-dir.mjs", "-p", "process.env.TCS_DATA_DIR"],
      {
        cwd: serverDir,
        encoding: "utf8",
        env: value === undefined ? env : { ...env, TCS_DATA_DIR: value },
      },
    );
    expect(output.trim()).toBe(expected);
  });
});
