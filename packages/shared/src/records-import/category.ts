/** Normalise workbook category labels (SPEC.md 7.2). */
export function normalizeRecordCategory(raw: string): string {
  const value = raw.trim();
  if (!value) {
    return value;
  }
  const slash = value.match(/^u\s*\/\s*(\d+)$/i);
  if (slash) {
    return `U${slash[1]}`;
  }
  const spaced = value.match(/^u\s+(\d+)$/i);
  if (spaced) {
    return `U${spaced[1]}`;
  }
  if (/^u\d+$/i.test(value)) {
    return value.replace(/^u/i, "U");
  }
  if (/^open\s+masters$/i.test(value)) {
    return "Open Masters";
  }
  if (/^\d+\s*-\s*\d+$/.test(value)) {
    return value.replace(/\s+/g, "");
  }
  const titled = value
    .split(/\s+/)
    .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1).toLowerCase() : part))
    .join(" ");
  if (/^elite$/i.test(value)) {
    return "Elite";
  }
  if (/^junior$/i.test(value)) {
    return "Junior";
  }
  if (/^u\d+$/i.test(titled)) {
    return titled.replace(/^U/i, "U");
  }
  return titled;
}
