import type { RecordResponse } from "@tcs/shared";
import { formatDurationMs } from "./formatTime";

export function genderLabel(gender: "M" | "W" | "X"): string {
  if (gender === "M") {
    return "Men";
  }
  if (gender === "W") {
    return "Women";
  }
  return "Mixed";
}

/** Fastest imported record per scope for one gender and record category. */
export function recordTimesFor(
  records: readonly RecordResponse[],
  gender: "M" | "W",
  recordCategory: string,
): string {
  const best = new Map<string, number>();
  for (const r of records) {
    if (r.gender !== gender || r.recordCategory !== recordCategory) {
      continue;
    }
    const prev = best.get(r.scope);
    if (prev === undefined || r.timeMs < prev) {
      best.set(r.scope, r.timeMs);
    }
  }
  return [...best.entries()]
    .map(
      ([scope, ms]) =>
        `${scope === "national" ? "National" : "Provincial"} ${formatDurationMs(ms)}`,
    )
    .join(" · ");
}
