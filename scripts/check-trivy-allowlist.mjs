#!/usr/bin/env node
/**
 * Gate Trivy GitHub Action pins behind a checked-in SHA allowlist (issue #192).
 * Scans every file under .github/workflows/ and fails unless each
 * aquasecurity/trivy-action or aquasecurity/setup-trivy reference is an
 * approved full commit SHA.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const ALLOWLIST_PATH = ".github/trivy-action-allowlist.txt";
export const WORKFLOWS_DIR = ".github/workflows";

export const TRIVY_ACTIONS = ["aquasecurity/trivy-action", "aquasecurity/setup-trivy"];

export const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/i;

export const REVIEW_MESSAGE =
  "A new Trivy version needs review and must be added to the allowlist before it can merge.";

const ACTION_NAME_PATTERN = TRIVY_ACTIONS.map((name) => name.replace("/", "\\/")).join("|");

/** uses: aquasecurity/trivy-action@ref  (quotes optional; github.com/ prefix optional) */
export const USES_PATTERN = new RegExp(
  String.raw`(?:^|[\s"'\[{,])(?:uses\s*:\s*)['"]?(?:github\.com\/)?(${ACTION_NAME_PATTERN})(?:@([^\s"'#]+))?`,
  "gi",
);

/** Bare action@ref anywhere in a workflow file, including comments. */
export const REF_PATTERN = new RegExp(
  String.raw`(?:github\.com\/)?(${ACTION_NAME_PATTERN})@([^\s"'#]+)`,
  "gi",
);

/**
 * @typedef {{ action: string, sha: string }} AllowlistEntry
 * @typedef {{ filePath: string, line: number, action: string, ref: string | null, reason: string }} Finding
 */

/**
 * @param {string} text
 * @returns {Map<string, Set<string>>}
 */
export function parseAllowlist(text) {
  /** @type {Map<string, Set<string>>} */
  const approved = new Map(TRIVY_ACTIONS.map((action) => [action, new Set()]));

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line.length === 0) {
      continue;
    }
    const parts = line.split(/\s+/);
    const action = (parts[0] ?? "").toLowerCase();
    const sha = (parts[1] ?? "").toLowerCase();
    if (!TRIVY_ACTIONS.includes(action) || !FULL_SHA_PATTERN.test(sha) || parts.length !== 2) {
      throw new Error(`Invalid allowlist line: ${rawLine}`);
    }
    approved.get(action)?.add(sha);
  }

  return approved;
}

/**
 * @param {string} dirPath
 * @returns {string[]}
 */
export function listWorkflowFiles(dirPath) {
  /** @type {string[]} */
  const files = [];

  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (entry.isFile() || (entry.isSymbolicLink() && statSync(fullPath).isFile())) {
        files.push(fullPath);
      }
    }
  };

  walk(dirPath);
  return files.sort();
}

/**
 * @param {string} action
 * @returns {string}
 */
export function normalizeAction(action) {
  return action.replace(/^github\.com\//i, "").toLowerCase();
}

/**
 * @param {string} text
 * @param {string} filePath
 * @param {Map<string, Set<string>>} approved
 * @returns {Finding[]}
 */
export function scanWorkflowText(text, filePath, approved) {
  /** @type {Finding[]} */
  const findings = [];
  const seen = new Set();
  const lines = text.split(/\r?\n/);

  const record = (lineNumber, action, ref) => {
    const normalizedAction = normalizeAction(action);
    const key = `${lineNumber}:${normalizedAction}:${ref ?? ""}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);

    if (ref === null || ref.length === 0) {
      findings.push({
        filePath,
        line: lineNumber,
        action: normalizedAction,
        ref,
        reason: "reference is not pinned to a full commit SHA",
      });
      return;
    }

    if (!FULL_SHA_PATTERN.test(ref)) {
      findings.push({
        filePath,
        line: lineNumber,
        action: normalizedAction,
        ref,
        reason: "reference is a tag or branch, not an approved full commit SHA",
      });
      return;
    }

    const sha = ref.toLowerCase();
    if (!approved.get(normalizedAction)?.has(sha)) {
      findings.push({
        filePath,
        line: lineNumber,
        action: normalizedAction,
        ref: sha,
        reason: "SHA is not on the approved allowlist",
      });
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNumber = i + 1;

    for (const match of line.matchAll(USES_PATTERN)) {
      record(lineNumber, match[1] ?? "", match[2] ?? null);
    }
    for (const match of line.matchAll(REF_PATTERN)) {
      record(lineNumber, match[1] ?? "", match[2] ?? null);
    }
  }

  return findings;
}

/**
 * @param {{
 *   root?: string,
 *   allowlistPath?: string,
 *   workflowsDir?: string,
 *   readFile?: (filePath: string) => string,
 *   listFiles?: (dirPath: string) => string[],
 * }} [options]
 * @returns {Finding[]}
 */
export function scanRepository(options = {}) {
  const root = options.root ?? ROOT;
  const allowlistPath = options.allowlistPath ?? path.join(root, ALLOWLIST_PATH);
  const workflowsDir = options.workflowsDir ?? path.join(root, WORKFLOWS_DIR);
  const readFile = options.readFile ?? ((filePath) => readFileSync(filePath, "utf8"));
  const listFiles = options.listFiles ?? listWorkflowFiles;

  const approved = parseAllowlist(readFile(allowlistPath));
  /** @type {Finding[]} */
  const findings = [];

  for (const filePath of listFiles(workflowsDir)) {
    const relativePath = path.relative(root, filePath).replaceAll("\\", "/");
    findings.push(...scanWorkflowText(readFile(filePath), relativePath, approved));
  }

  return findings;
}

/**
 * @param {Finding[]} findings
 * @returns {string}
 */
export function formatFindings(findings) {
  return findings
    .map((finding) => {
      const ref = finding.ref ? `@${finding.ref}` : "";
      return `${finding.filePath}:${finding.line} ${finding.action}${ref}: ${finding.reason}`;
    })
    .join("\n");
}

function main() {
  let findings;
  try {
    findings = scanRepository();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Trivy action allowlist check failed:\n${message}`);
    console.error(`\n${REVIEW_MESSAGE}`);
    console.error(`Allowlist: ${ALLOWLIST_PATH}`);
    process.exitCode = 1;
    return;
  }

  if (findings.length === 0) {
    console.log("Trivy action allowlist check passed.");
    return;
  }

  console.error("Trivy action allowlist check failed:\n");
  console.error(formatFindings(findings));
  console.error(`\n${REVIEW_MESSAGE}`);
  console.error(`Allowlist: ${ALLOWLIST_PATH}`);
  console.error("See SECURITY.md for how to approve a new Trivy version.");
  process.exitCode = 1;
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main();
}
