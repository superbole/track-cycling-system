#!/usr/bin/env node
/**
 * Lightweight POPIA / synthetic-data guardrail (issue #68, SPEC.md 8.2).
 * Fails CI when tracked source, tests, fixtures or docs contain:
 * - personal email addresses outside known synthetic / noreply domains
 * - 13-digit sequences that look like South African ID numbers
 *
 * Allowlist a false-positive 13-digit token with a same-line comment:
 *   // pii-allow: not-an-sa-id
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Domains that are safe in fixtures, docs and examples. */
export const ALLOWED_EMAIL_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.local",
  "users.noreply.github.com",
]);

/** Extensions and paths scanned (tracked files only). */
export const SCANNED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".csv",
  ".sql",
  ".yml",
  ".yaml",
  ".html",
  ".css",
  ".txt",
  ".env",
  ".example",
]);

export const SKIP_PATH_SEGMENTS = new Set(["node_modules", "dist", "coverage", "dev-dist"]);

/** Matches local-part@domain emails (case-insensitive). */
export const EMAIL_PATTERN =
  /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,}))(?![A-Za-z0-9._%+-])/g;

/**
 * Standalone 13-digit runs (SA ID length).
 * Boundaries exclude letters so Git commit / Action SHAs that embed digit
 * runs are not flagged (e.g. ...c9672175517039b...).
 */
export const SA_ID_PATTERN = /(?<![A-Za-z0-9])([0-9]{13})(?![A-Za-z0-9])/g;

/** Same-line marker that opts a 13-digit match out of the SA-ID check. */
export const SA_ID_ALLOW_MARKER = /pii-allow:\s*not-an-sa-id/i;

/**
 * @typedef {{ kind: 'email' | 'sa_id', match: string, line: number, column: number, detail?: string }} Finding
 */

/**
 * @param {string} filePath
 * @returns {boolean}
 */
export function shouldScanPath(filePath) {
  const normalized = filePath.replaceAll("\\", "/");
  if (normalized === "package-lock.json" || normalized.endsWith("/package-lock.json")) {
    return false;
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => SKIP_PATH_SEGMENTS.has(segment))) {
    return false;
  }
  const ext = path.extname(normalized).toLowerCase();
  if (ext === "" && (normalized.endsWith(".env") || normalized.includes(".env."))) {
    return true;
  }
  return SCANNED_EXTENSIONS.has(ext);
}

/**
 * @param {string} email
 * @returns {boolean}
 */
export function isAllowedEmail(email) {
  const at = email.lastIndexOf("@");
  if (at < 0) {
    return false;
  }
  const domain = email.slice(at + 1).toLowerCase();
  return ALLOWED_EMAIL_DOMAINS.has(domain);
}

/**
 * @param {string} text
 * @param {string} [filePath]
 * @returns {Finding[]}
 */
export function scanText(text, filePath = "<memory>") {
  /** @type {Finding[]} */
  const findings = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNumber = i + 1;

    for (const match of line.matchAll(EMAIL_PATTERN)) {
      const email = match[1] ?? "";
      if (!isAllowedEmail(email)) {
        findings.push({
          kind: "email",
          match: email,
          line: lineNumber,
          column: (match.index ?? 0) + 1,
          detail: `disallowed domain in ${filePath}`,
        });
      }
    }

    if (SA_ID_ALLOW_MARKER.test(line)) {
      continue;
    }

    for (const match of line.matchAll(SA_ID_PATTERN)) {
      findings.push({
        kind: "sa_id",
        match: match[1] ?? "",
        line: lineNumber,
        column: (match.index ?? 0) + 1,
        detail: `13-digit pattern in ${filePath} (add // pii-allow: not-an-sa-id if synthetic)`,
      });
    }
  }

  return findings;
}

/**
 * @param {Iterable<string>} filePaths
 * @param {{ readFile?: (path: string) => string }} [options]
 * @returns {Finding[]}
 */
export function scanFiles(filePaths, options = {}) {
  const readFile =
    options.readFile ?? ((filePath) => readFileSync(path.join(ROOT, filePath), "utf8"));
  /** @type {Finding[]} */
  const findings = [];

  for (const filePath of filePaths) {
    if (!shouldScanPath(filePath)) {
      continue;
    }
    let text;
    try {
      text = readFile(filePath);
    } catch {
      continue;
    }
    for (const finding of scanText(text, filePath)) {
      findings.push({ ...finding, detail: finding.detail });
    }
  }

  return findings;
}

/**
 * @returns {string[]}
 */
export function listTrackedFiles() {
  const output = execFileSync("git", ["ls-files", "-z"], {
    cwd: ROOT,
    encoding: "buffer",
    maxBuffer: 32 * 1024 * 1024,
  });
  return output
    .toString("utf8")
    .split("\0")
    .filter((entry) => entry.length > 0);
}

/**
 * @param {Finding[]} findings
 * @returns {string}
 */
export function formatFindings(findings) {
  return findings
    .map((finding) => {
      const label = finding.kind === "email" ? "personal email" : "SA ID-like number";
      return `${label}: ${finding.match} (line ${finding.line}, col ${finding.column})${finding.detail ? ` — ${finding.detail}` : ""}`;
    })
    .join("\n");
}

function main() {
  const files = listTrackedFiles();
  const findings = scanFiles(files);
  if (findings.length === 0) {
    console.log(`PII check passed (${files.length} tracked paths scanned).`);
    return;
  }

  console.error("PII check failed:\n");
  console.error(formatFindings(findings));
  console.error(
    "\nUse synthetic data only (SPEC.md 8.2). Allowed email domains: " +
      [...ALLOWED_EMAIL_DOMAINS].join(", "),
  );
  process.exitCode = 1;
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main();
}
