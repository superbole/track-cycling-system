import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Runs the real ./tcs against a stand-in `docker` that keeps image tags as files, so the order of
 * steps and every refusal are covered without Docker.
 */
const FAKE_DOCKER = `#!/usr/bin/env bash
S="$FAKE_STATE"; echo "docker $*" >>"$S/log"
tagfile() { echo "$S/tags/$(tr '/:' '__' <<<"$1")"; }
case "$1 $2" in
  "image inspect") cat "$(tagfile "$5")" 2>/dev/null || exit 1 ;;
  "image rm") rm -f "$(tagfile "$3")" ;;
  "tag "*) cp "$(tagfile "$2")" "$(tagfile "$3")" ;;
  "pull "*) [[ -f "$S/registry" ]] || exit 1; cp "$S/registry" "$(tagfile "$2")" ;;
  "build "*) echo built >"$(tagfile "$3")" ;;
  "run --rm") cat "$S/migrations/$(cat "$(tagfile "$5")")" ;;
  "compose ps") [[ -f "$S/stopped" ]] || echo container ;;
  "compose up") id="$(cat "$(tagfile track-cycling-system:local)")"; [[ ! -f "$S/broken-$id" ]] ;;
  "compose exec"|"compose run")
    case "$*" in
      *"run backup -- before-update") [[ -f "$S/no-backup" ]] && exit 1; echo "Backup written to /data/backups/B1" ;;
      *"run restore"*) [[ ! -f "$S/no-restore" ]] ;;
      *"test -f"*) [[ ! -f "$S/bundle-gone" ]] ;;
    esac ;;
esac
`;

let dir;
let state;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "tcs-cli-"));
  state = path.join(dir, "state");
  for (const sub of ["bin", "state/tags", "state/migrations"]) {
    mkdirSync(path.join(dir, sub), { recursive: true });
  }
  copyFileSync(new URL("../tcs", import.meta.url), path.join(dir, "tcs"));
  writeFileSync(path.join(dir, "bin/docker"), FAKE_DOCKER, { mode: 0o755 });
  set("tags/track-cycling-system_local", "v1");
  set("registry", "v2");
  set("migrations/v1", "001_init.sql\n");
  set("migrations/v2", "001_init.sql\n");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const set = (name, text = "") => writeFileSync(path.join(state, name), `${text.trimEnd()}\n`);
const image = (name) => {
  const file = path.join(state, `tags/track-cycling-system_${name}`);
  return existsSync(file) ? readFileSync(file, "utf8").trim() : null;
};
const log = () => readFileSync(path.join(state, "log"), "utf8");

function tcs(...args) {
  writeFileSync(path.join(state, "log"), "");
  const result = spawnSync("bash", [path.join(dir, "tcs"), ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
      FAKE_STATE: state,
    },
  });
  return { code: result.status, out: result.stdout + result.stderr };
}

describe("./tcs update", () => {
  it("backs up, switches to the new image and keeps the old one installed", () => {
    expect(tcs("update").code).toBe(0);
    expect(image("local")).toBe("v2");
    expect(image("previous")).toBe("v1");
    expect(image("next")).toBeNull();
    const steps = log();
    expect(steps).toContain("pull ghcr.io/superbole/track-cycling-system:stable");
    expect(steps.indexOf("run backup")).toBeLessThan(steps.indexOf("compose up"));
  });

  it("changes nothing when the download or the backup fails", () => {
    rmSync(path.join(state, "registry"));
    expect(tcs("update", "1.2.3").code).not.toBe(0);
    set("registry", "v2");
    set("no-backup");
    expect(tcs("update").code).not.toBe(0);
    expect(image("local")).toBe("v1");
    expect(image("previous")).toBeNull();
    expect(log()).not.toContain("compose up");
  });

  it("keeps the previous image when it is already up to date", () => {
    tcs("update");
    expect(tcs("update").out).toContain("Already on this version");
    expect(image("previous")).toBe("v1");
  });

  it("says how to go back when the new version does not start", () => {
    set("broken-v2");
    const result = tcs("update");
    expect(result.code).toBe(1);
    expect(result.out).toContain("./tcs rollback");
    expect(tcs("rollback").code).toBe(0);
    expect(image("local")).toBe("v1");
  });

  it("backs up a stopped app too, and refuses an odd version name", () => {
    set("stopped");
    expect(tcs("update", "--build").code).toBe(0);
    expect(log()).toContain("compose run --rm -T tcs npm run backup -- before-update");
    expect(image("local")).toBe("built");
    expect(tcs("update", "latest; rm").code).toBe(1);
  });
});

describe("./tcs rollback", () => {
  it("switches back in one command and keeps the data", () => {
    tcs("update");
    expect(tcs("rollback").code).toBe(0);
    expect(image("local")).toBe("v1");
    expect(image("previous")).toBe("v2");
    expect(log()).not.toContain("run restore");
  });

  it("refuses without a previous version", () => {
    const result = tcs("rollback");
    expect(result.code).toBe(1);
    expect(result.out).toContain("no previous version");
  });

  it("explains first, then restores the backup, when the update changed the database", () => {
    set("migrations/v2", "001_init.sql\n023_new.sql\n");
    tcs("update");
    const refused = tcs("rollback");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("023_new.sql");
    expect(refused.out).toContain("/data/backups/B1");
    expect(image("local")).toBe("v2");

    expect(tcs("rollback", "--restore-data").code).toBe(0);
    expect(image("local")).toBe("v1");
    const steps = log();
    expect(steps).toContain("npm run restore -- /data/backups/B1");
    expect(steps.indexOf("compose stop")).toBeLessThan(steps.indexOf("run restore"));
  });

  it("stays on the newer version when the backup is gone or cannot be restored", () => {
    set("migrations/v2", "001_init.sql\n023_new.sql\n");
    tcs("update");
    set("bundle-gone");
    expect(tcs("rollback", "--restore-data").code).toBe(1);
    expect(log()).not.toContain("compose stop");
    rmSync(path.join(state, "bundle-gone"));
    set("no-restore");
    const result = tcs("rollback", "--restore-data");
    expect(result.code).toBe(1);
    expect(result.out).toContain("newer version is running again");
    expect(image("local")).toBe("v2");
  });
});
