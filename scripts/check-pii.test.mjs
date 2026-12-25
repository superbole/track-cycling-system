import { describe, expect, it } from "vitest";
import {
  formatFindings,
  isAllowedEmail,
  listTrackedFiles,
  scanFiles,
  scanText,
  shouldScanPath,
} from "./check-pii.mjs";

/** Assemble samples so this test file does not trip the repo PII scanner. */
const email = (local, domain) => `${local}@${domain}`;
const personalEmail = email("person", "gmail.com");
const clubEmail = email("official", "club.co.za");
const leakedEmail = email("leak", "personal.example.invalid");
const ignoredEmail = email("ignored", "gmail.com");
const idLike = ["90010148", "00088"].join("");
const stamp13 = ["20261225", "10550"].join("");

describe("shouldScanPath", () => {
  it("scans source, fixtures and docs", () => {
    expect(shouldScanPath("packages/server/src/app.ts")).toBe(true);
    expect(shouldScanPath("docs/sample-entries.csv")).toBe(true);
    expect(shouldScanPath("README.md")).toBe(true);
    expect(shouldScanPath(".env.example")).toBe(true);
  });

  it("skips lockfile and build outputs", () => {
    expect(shouldScanPath("package-lock.json")).toBe(false);
    expect(shouldScanPath("packages/web/dist/index.html")).toBe(false);
    expect(shouldScanPath("node_modules/foo/index.js")).toBe(false);
  });
});

describe("isAllowedEmail", () => {
  it("allows synthetic and noreply domains", () => {
    expect(isAllowedEmail("rider@example.com")).toBe(true);
    expect(isAllowedEmail("dev@example.org")).toBe(true);
    expect(isAllowedEmail("ops@example.net")).toBe(true);
    expect(isAllowedEmail("local@test.local")).toBe(true);
    expect(isAllowedEmail("123+bot@users.noreply.github.com")).toBe(true);
  });

  it("rejects other domains", () => {
    expect(isAllowedEmail(personalEmail)).toBe(false);
    expect(isAllowedEmail(clubEmail)).toBe(false);
  });
});

describe("scanText", () => {
  it("flags disallowed emails and ignores allowed ones", () => {
    const text = [
      "contact rider@example.com for fixtures",
      `do not use ${personalEmail} in tests`,
    ].join("\n");
    const findings = scanText(text, "fixture.ts");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      kind: "email",
      match: personalEmail,
      line: 2,
    });
  });

  it("flags standalone 13-digit numbers", () => {
    const findings = scanText(`nationalId: ${idLike}`, "fixture.csv");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      kind: "sa_id",
      match: idLike,
      line: 1,
    });
  });

  it("allows 13-digit tokens marked as non-ID on the same line", () => {
    const findings = scanText(`const stamp = ${stamp13}; // pii-allow: not-an-sa-id`, "fixture.ts");
    expect(findings).toHaveLength(0);
  });

  it("does not flag shorter or longer digit runs", () => {
    expect(scanText("id=123456789012", "a.ts")).toHaveLength(0);
    expect(scanText("id=12345678901234", "a.ts")).toHaveLength(0);
  });

  it("does not flag 13-digit runs embedded in hex SHAs", () => {
    const shaLine =
      "uses: anthropics/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23 # v1.0.298";
    expect(scanText(shaLine, ".github/workflows/claude.yml")).toHaveLength(0);
  });
});

describe("scanFiles / formatFindings", () => {
  it("scans an in-memory file map", () => {
    const findings = scanFiles(["safe.ts", "bad.ts", "package-lock.json"], {
      readFile: (filePath) => {
        if (filePath === "safe.ts") {
          return "email: safe@example.com\n";
        }
        if (filePath === "bad.ts") {
          return `email: ${leakedEmail}\n`;
        }
        return `email: ${ignoredEmail}\n`;
      },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.match).toBe(leakedEmail);
    expect(formatFindings(findings)).toContain("personal email");
  });

  it("passes a scan of the tracked repository files", () => {
    const findings = scanFiles(listTrackedFiles());
    expect(findings, findings.map((finding) => finding.match).join(", ")).toEqual([]);
  });
});
