/**
 * Image tags for a release (SPEC.md 9.3, 9.4).
 *   node scripts/release-tags.mjs v1.2.3         -> 1.2.3, 1.2, stable
 *   node scripts/release-tags.mjs v1.2.3-beta.4  -> 1.2.3-beta.4, beta
 * Prints GitHub Actions outputs: version, channel, tags (space-separated image names).
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const IMAGE = "ghcr.io/superbole/track-cycling-system";

const NUMBER = "(?:0|[1-9]\\d*)";
const TAG = new RegExp(`^v((${NUMBER}\\.${NUMBER})\\.${NUMBER})(-beta\\.${NUMBER})?$`);

/** @param {string} tag */
export function releaseFor(tag) {
  const match = TAG.exec(tag);
  if (!match) {
    throw new Error(`"${tag}" is not a release tag. Use vX.Y.Z or vX.Y.Z-beta.N.`);
  }
  const [, base, minor, beta = ""] = match;
  const version = `${base}${beta}`;
  // A beta never moves the X.Y tag: organisers may follow it.
  const names = beta ? [version, "beta"] : [version, minor, "stable"];
  return {
    version,
    channel: beta ? "beta" : "stable",
    tags: names.map((name) => `${IMAGE}:${name}`),
  };
}

/** The app shows APP_VERSION on /api/v1/health, so the tag must agree with it. */
export function assertAppVersion(version, versionSource) {
  const appVersion = /APP_VERSION = "([^"]+)"/.exec(versionSource)?.[1];
  if (version !== appVersion) {
    throw new Error(
      `The tag says ${version} but packages/shared/src/version.ts says ${appVersion}.`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const release = releaseFor(process.argv[2] ?? "");
    const versionFile = new URL("../packages/shared/src/version.ts", import.meta.url);
    assertAppVersion(release.version, readFileSync(versionFile, "utf8"));
    console.log(`version=${release.version}`);
    console.log(`channel=${release.channel}`);
    console.log(`tags=${release.tags.join(" ")}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
