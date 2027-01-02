import type { RiderStatusCode } from "@tcs/shared";

/**
 * Riders who can still be given a sprint place, a lap or a place in an entered order. A relegated
 * rider is still in the race; the other statuses end or prevent the ride (SPEC.md 4.5).
 */
export function isStillInRace(rider: { status: RiderStatusCode | null }): boolean {
  return rider.status === null || rider.status === "REL";
}
