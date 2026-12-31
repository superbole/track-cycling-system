import type { LiveDisplayRace, LiveDisplayRow, RaceStatus } from "@tcs/shared";

export type LiveBanner = {
  /** Visible banner text, always shown (colour is never the only signal). */
  text: string;
  tone: "provisional" | "official" | "corrected" | "cancelled" | "pending";
};

/** State banner for the current race (SPEC.md 6.5 D, issue #40). */
export function liveBanner(status: RaceStatus, cancelReason: string | null): LiveBanner {
  switch (status) {
    case "official":
      return { text: "OFFICIAL", tone: "official" };
    case "corrected":
      return { text: "CORRECTED", tone: "corrected" };
    case "cancelled":
      return { text: cancelReason ? `CANCELLED: ${cancelReason}` : "CANCELLED", tone: "cancelled" };
    case "racing":
      return { text: "RACING · PROVISIONAL", tone: "provisional" };
    case "provisional":
      return { text: "PROVISIONAL", tone: "provisional" };
    default:
      return { text: "NOT STARTED", tone: "pending" };
  }
}

export function distanceLabel(
  race: Pick<LiveDisplayRace, "distanceValue" | "distanceUnit">,
): string {
  return `${race.distanceValue} ${race.distanceUnit}`;
}

/** The record row to announce: the first flagged row (a 1500m winner). */
export function recordRow(rows: readonly LiveDisplayRow[]): LiveDisplayRow | undefined {
  return rows.find((row) => row.recordFlag !== "none");
}

/** Winner's time (Scratch / 1500m) from the first row that carries one. */
export function winnerTimeMs(rows: readonly LiveDisplayRow[]): number | null {
  return rows.find((row) => row.winnerTimeMs !== null)?.winnerTimeMs ?? null;
}

/** Position cell: place, or the rider's status code (DNF, DSQ...) when unplaced. */
export function positionLabel(row: LiveDisplayRow): string {
  if (row.position !== null) {
    return String(row.position);
  }
  return row.status ?? "–";
}
