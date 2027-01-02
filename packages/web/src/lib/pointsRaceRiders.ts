import type { RiderStatusCode } from "@tcs/shared";

/** Riders offered for sprint places and lap events: those with no status. */
export function canTakeSprintOrLap(rider: { status: RiderStatusCode | null }): boolean {
  return rider.status === null;
}
