import { describe, expect, it } from "vitest";
import {
  REVIEW_MESSAGE,
  formatFindings,
  parseAllowlist,
  scanRepository,
  scanWorkflowText,
} from "./check-trivy-allowlist.mjs";

const APPROVED_SHA = "ed142fd0673e97e23eac54620cfb913e5ce36c25";
const UNAPPROVED_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ALLOWLIST = `aquasecurity/trivy-action ${APPROVED_SHA}\n`;

const approved = parseAllowlist(ALLOWLIST);

describe("parseAllowlist", () => {
  it("loads the seeded trivy-action SHA", () => {
    expect(approved.get("aquasecurity/trivy-action")?.has(APPROVED_SHA)).toBe(true);
  });

  it("rejects a malformed line", () => {
    expect(() => parseAllowlist("aquasecurity/trivy-action v0.36.0\n")).toThrow(
      /Invalid allowlist/,
    );
  });
});

describe("scanWorkflowText", () => {
  it("accepts an approved full SHA", () => {
    const text = `      - uses: aquasecurity/trivy-action@${APPROVED_SHA} # v0.36.0\n`;
    expect(scanWorkflowText(text, ".github/workflows/ci.yml", approved)).toEqual([]);
  });

  it("rejects an unapproved SHA", () => {
    const text = `      - uses: aquasecurity/trivy-action@${UNAPPROVED_SHA}\n`;
    const findings = scanWorkflowText(text, ".github/workflows/ci.yml", approved);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      action: "aquasecurity/trivy-action",
      ref: UNAPPROVED_SHA,
      reason: "SHA is not on the approved allowlist",
    });
    expect(formatFindings(findings)).toContain(UNAPPROVED_SHA);
  });

  it("rejects a tag reference", () => {
    const text = "      - uses: aquasecurity/trivy-action@v0.36.0\n";
    const findings = scanWorkflowText(text, ".github/workflows/ci.yml", approved);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      action: "aquasecurity/trivy-action",
      ref: "v0.36.0",
      reason: "reference is a tag or branch, not an approved full commit SHA",
    });
  });

  it("rejects an unpinned uses reference", () => {
    const text = "      - uses: aquasecurity/trivy-action\n";
    const findings = scanWorkflowText(text, ".github/workflows/ci.yml", approved);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.reason).toMatch(/not pinned/);
  });

  it("rejects an unapproved setup-trivy SHA", () => {
    const text = `      - uses: aquasecurity/setup-trivy@${UNAPPROVED_SHA}\n`;
    const findings = scanWorkflowText(text, ".github/workflows/ci.yml", approved);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.action).toBe("aquasecurity/setup-trivy");
  });
});

describe("scanRepository", () => {
  it("passes the checked-in workflows and allowlist", () => {
    expect(scanRepository()).toEqual([]);
  });

  it("fails when a workflow file uses an unapproved SHA", () => {
    const findings = scanRepository({
      readFile: (filePath) => {
        if (filePath.endsWith("trivy-action-allowlist.txt")) {
          return ALLOWLIST;
        }
        return `uses: aquasecurity/trivy-action@${UNAPPROVED_SHA}\n`;
      },
      listFiles: () => ["/repo/.github/workflows/ci.yml"],
      root: "/repo",
      allowlistPath: "/repo/.github/trivy-action-allowlist.txt",
      workflowsDir: "/repo/.github/workflows",
    });
    expect(findings).toHaveLength(1);
    expect(REVIEW_MESSAGE).toMatch(/needs review/);
    expect(REVIEW_MESSAGE).toMatch(/allowlist/);
  });
});
