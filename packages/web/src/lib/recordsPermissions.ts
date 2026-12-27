import { canPerform, type Role } from "@tcs/shared";

export function canImportRecords(roles: readonly Role[]): boolean {
  return canPerform(roles, "import_entries_or_records");
}

export function canLockRecords(roles: readonly Role[]): boolean {
  return canPerform(roles, "review_and_lock_records");
}
