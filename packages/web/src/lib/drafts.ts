import { changedByText, type Role } from "@tcs/shared";

/**
 * Phone drafts (SPEC.md 6.4). A draft is a half-entered form kept in localStorage,
 * marked "Not saved" in the UI. Drafts are the only race data kept on the phone:
 * they are deleted on save, discard or logout, and are never sent automatically.
 */
const PREFIX = "tcs:draft:";

export type StoredDraft<T> = {
  values: T;
  /** Resource version the draft was started from (0 = not saved yet). */
  baseVersion: number;
  savedAt: string;
};

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function draftKey(...parts: string[]): string {
  return PREFIX + parts.join(":");
}

export function saveDraft<T>(key: string, values: T, baseVersion: number): void {
  const draft: StoredDraft<T> = { values, baseVersion, savedAt: new Date().toISOString() };
  try {
    storage()?.setItem(key, JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the in-memory form still works.
  }
}

export function loadDraft<T>(key: string): StoredDraft<T> | null {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as StoredDraft<T>;
    if (typeof parsed !== "object" || parsed === null || !("values" in parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function deleteDraft(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // ignore
  }
}

/** Delete every draft (logout). */
export function clearAllDrafts(): void {
  const store = storage();
  if (!store) {
    return;
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.startsWith(PREFIX)) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      store.removeItem(key);
    }
  } catch {
    // ignore
  }
}

/** True when a failed write got no answer from the server (network drop or timeout). */
export function isNoAnswerError(error: unknown): boolean {
  if (error instanceof TypeError) {
    return true;
  }
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number" &&
    [0, 408, 502, 503, 504].includes((error as { status: number }).status)
  );
}

/** How long a save may wait for an answer before it counts as "Not confirmed". */
export const SAVE_TIMEOUT_MS = 15_000;

/** Thrown when a save gets no answer within the client timeout. Counts as no answer. */
export class SaveTimeoutError extends Error {
  readonly status = 408;
  constructor() {
    super("Save timed out");
    this.name = "SaveTimeoutError";
  }
}

/**
 * Stop waiting for a hung save after `ms`. The request is not cancelled: a retry reuses the
 * same idempotency key, so a late success on the server cannot produce a second save.
 */
export function withSaveTimeout<T>(promise: Promise<T>, ms: number = SAVE_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SaveTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Conflict wording (SPEC.md 6.4). The role read with the server copy wins, so it is right after a
 * reload too; the 409's own message is the fallback, then the generic wording.
 */
export function changedByMessage(
  role: Role | null | undefined,
  conflictMessage: string | null,
): string {
  return role ? changedByText(role) : (conflictMessage ?? changedByText());
}
