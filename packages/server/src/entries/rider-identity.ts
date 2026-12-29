import type { EntryRiderGender } from "@tcs/shared";

export type RiderIdentityFields = {
  firstName: string;
  lastName: string;
  gender: EntryRiderGender | "X";
};

/** Same comparison used when resolving a rider on entry create (store.ts). */
export function storedRiderIdentityDiffers(
  stored: RiderIdentityFields,
  incoming: RiderIdentityFields,
): boolean {
  return (
    stored.firstName !== incoming.firstName ||
    stored.lastName !== incoming.lastName ||
    stored.gender !== incoming.gender
  );
}
