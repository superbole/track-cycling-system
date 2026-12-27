export type ParsedRecordTime =
  | { kind: "time"; timeMs: number }
  | { kind: "empty" }
  | { kind: "error"; message: string };

function parseClockText(text: string): ParsedRecordTime {
  const normalised = text.trim().replace(",", ".");
  if (!normalised || normalised === "-") {
    return { kind: "empty" };
  }
  const match = normalised.match(/^(\d+):(\d+(?:\.\d+)?)$/);
  if (!match) {
    return { kind: "error", message: `Unrecognised time format: ${text}` };
  }
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) {
    return { kind: "error", message: `Invalid time: ${text}` };
  }
  const timeMs = Math.round((minutes * 60 + seconds) * 1000);
  if (timeMs <= 0) {
    return { kind: "error", message: `Time must be positive: ${text}` };
  }
  return { kind: "time", timeMs };
}

function parseNumericTime(value: number): ParsedRecordTime {
  if (!Number.isFinite(value) || value <= 0) {
    return { kind: "empty" };
  }
  if (value < 1) {
    const timeMs = Math.round(value * 24 * 60 * 60 * 1000);
    return timeMs > 0 ? { kind: "time", timeMs } : { kind: "empty" };
  }
  if (value < 3600) {
    const timeMs = Math.round(value * 1000);
    return timeMs > 0 ? { kind: "time", timeMs } : { kind: "empty" };
  }
  return { kind: "error", message: `Numeric time out of range: ${value}` };
}

/** Parse workbook time cells: text clocks, numeric serials, or "-" for no record (SPEC.md 7.2). */
export function parseRecordTime(raw: unknown): ParsedRecordTime {
  if (raw === null || raw === undefined) {
    return { kind: "empty" };
  }
  if (typeof raw === "number") {
    return parseNumericTime(raw);
  }
  const text = String(raw).trim();
  if (!text || text === "-") {
    return { kind: "empty" };
  }
  const numeric = Number(text.replace(",", "."));
  if (text.match(/^\d+(\.\d+)?$/) && !text.includes(":")) {
    return parseNumericTime(numeric);
  }
  return parseClockText(text);
}