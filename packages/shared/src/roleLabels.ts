import type { Role } from "./permissions.js";

/** Role names as officials read them (SPEC.md 5.3, 5.6): one list for the server and the web app. */
export const ROLE_LABELS: Record<Role, string> = {
  system_admin: "System Admin",
  race_secretary: "Race Secretary",
  judge: "Judge",
  judge_referee: "Judge Referee",
  pc: "President of Commissaires",
  race_director: "Race Director",
  live_screen: "Live Screen",
};

/** Conflict wording (SPEC.md 6.4); generic when the role is not known. */
export function changedByText(role?: Role | null): string {
  return `This was changed by ${role ? ROLE_LABELS[role] : "another official"}; reload and check`;
}
