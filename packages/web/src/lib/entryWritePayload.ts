import type { CreateEntryInput, EntryOfficialResponse, UpdateEntryInput } from "@tcs/shared";

function normalizeCsaId(value: string | null | undefined): string | null {
  if (!value?.trim()) {
    return null;
  }
  return value.trim();
}

/** Build a PATCH body with only changed fields; avoids wiping CSA ID when hidden. */
export function buildEntryUpdatePatch(options: {
  initial: EntryOfficialResponse;
  body: CreateEntryInput;
  canEditCategory: boolean;
  showCsaId: boolean;
  /** Sent only with a change that can rescore a reopened race (#504). */
  reason?: string;
}): UpdateEntryInput {
  const { initial, body, canEditCategory, showCsaId } = options;
  const reason = options.reason?.trim();
  const patch: UpdateEntryInput = {};

  if (body.raceNumber !== initial.raceNumber) {
    patch.raceNumber = body.raceNumber;
  }
  if (body.provinceOrClub !== (initial.provinceOrClub || "")) {
    patch.provinceOrClub = body.provinceOrClub ?? "";
  }
  if (
    body.events.length !== initial.events.length ||
    body.events.some((event, index) => event !== initial.events[index])
  ) {
    patch.events = body.events;
  }
  if (canEditCategory && body.categoryId !== initial.categoryId) {
    patch.categoryId = body.categoryId;
  }

  const nextCsa = showCsaId ? normalizeCsaId(body.csaId) : undefined;
  const prevCsa = "csaId" in initial ? initial.csaId : null;
  const riderFieldChange =
    body.firstName !== initial.firstName ||
    body.lastName !== initial.lastName ||
    body.gender !== initial.gender ||
    (showCsaId && nextCsa !== prevCsa);

  if (body.firstName !== initial.firstName) {
    patch.firstName = body.firstName;
  }
  if (body.lastName !== initial.lastName) {
    patch.lastName = body.lastName;
  }
  if (
    canEditCategory &&
    (body.gender === "M" || body.gender === "W") &&
    body.gender !== initial.gender
  ) {
    patch.gender = body.gender;
  }
  if (showCsaId && nextCsa !== prevCsa) {
    patch.csaId = nextCsa ?? null;
  }
  if (riderFieldChange) {
    patch.riderVersion = initial.riderVersion;
  }
  if (reason && (patch.categoryId !== undefined || patch.provinceOrClub !== undefined)) {
    patch.reason = reason;
  }

  return patch;
}

export type EntryWriteFingerprint =
  | { kind: "create"; meetingId: string; body: CreateEntryInput }
  | {
      kind: "edit";
      meetingId: string;
      entryId: string;
      expectedVersion: number;
      patch: UpdateEntryInput;
    };

export function entryWriteFingerprint(value: EntryWriteFingerprint): string {
  return JSON.stringify(value);
}
