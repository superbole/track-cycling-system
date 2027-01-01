import type { RaceResultRow } from "@tcs/shared";

const RECORD_FLAG_LABELS: Record<RaceResultRow["recordFlag"], string> = {
  none: "",
  national_broken: "National record broken",
  national_equalled: "National record equalled",
  provincial_broken: "Provincial record broken",
  provincial_equalled: "Provincial record equalled",
};

/** Winner's time as m:ss.cc (SPEC.md 4.4). */
export function formatWinnerTime(ms: number | null): string {
  if (ms === null) return "";
  const totalCs = Math.round(ms / 10);
  const minutes = Math.floor(totalCs / 6000);
  const seconds = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

/** A flag is pending ("Record? — awaiting sign-off") until the PC or Judge Referee confirms it. */
export function recordCell(row: Pick<RaceResultRow, "recordFlag" | "recordSignedOff">): string {
  if (row.recordFlag === "none") return "";
  const label = RECORD_FLAG_LABELS[row.recordFlag];
  return row.recordSignedOff ? `${label} (signed off)` : `Record? — awaiting sign-off (${label})`;
}
