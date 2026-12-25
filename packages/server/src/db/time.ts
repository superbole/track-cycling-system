/** UTC ISO-8601 timestamp suitable for SQLite TEXT columns. */
export function utcNowIso(date: Date = new Date()): string {
  return date.toISOString();
}

/** Filesystem-safe UTC timestamp for backup directory names. */
export function utcTimestampForFilename(date: Date = new Date()): string {
  return date.toISOString().replaceAll(":", "-");
}
