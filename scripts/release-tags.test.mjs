import { describe, expect, it } from "vitest";
import { IMAGE, assertAppVersion, releaseFor } from "./release-tags.mjs";

describe("releaseFor", () => {
  it("tags a release with its number, its minor series and stable", () => {
    expect(releaseFor("v1.2.3")).toEqual({
      version: "1.2.3",
      channel: "stable",
      tags: [`${IMAGE}:1.2.3`, `${IMAGE}:1.2`, `${IMAGE}:stable`],
    });
  });

  it("keeps a beta away from stable and the minor series", () => {
    expect(releaseFor("v1.2.0-beta.4")).toEqual({
      version: "1.2.0-beta.4",
      channel: "beta",
      tags: [`${IMAGE}:1.2.0-beta.4`, `${IMAGE}:beta`],
    });
  });

  it.each(["", "1.2.3", "v1.2", "v1.2.3-rc.1", "v01.2.3", "v1.2.3 latest", "v1.2.3\nx=y"])(
    "refuses %j",
    (tag) => {
      expect(() => releaseFor(tag)).toThrow(/not a release tag/);
    },
  );
});

describe("assertAppVersion", () => {
  it("needs the tag and the version the app shows to agree", () => {
    const source = 'export const APP_VERSION = "1.2.3";';
    expect(() => assertAppVersion("1.2.3", source)).not.toThrow();
    expect(() => assertAppVersion("1.2.4", source)).toThrow(/says 1\.2\.3/);
  });
});
