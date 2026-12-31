/**
 * Role permission matrix from SPEC.md section 5.6 (decided 24 Dec 2026,
 * with the 25 Dec decision that Judge, Judge Referee and PC may move a race
 * to `racing` or `provisional`).
 *
 * Deny by default. The database (OfficialAssignment) is the authority for an
 * official's roles; token claims are display-only (SPEC.md 5.2).
 */

/** Roles that appear on OfficialAssignment rows (race-day / event roles). */
export const OFFICIAL_ROLES = [
  "race_secretary",
  "judge",
  "judge_referee",
  "pc",
  "race_director",
  "live_screen",
] as const;

export type OfficialRole = (typeof OFFICIAL_ROLES)[number];

/** System Admin is not an OfficialAssignment role; it comes from admin login. */
export const SYSTEM_ADMIN_ROLE = "system_admin" as const;

export type Role = OfficialRole | typeof SYSTEM_ADMIN_ROLE;

export const ROLES = [...OFFICIAL_ROLES, SYSTEM_ADMIN_ROLE] as const;

/**
 * One row per action in SPEC.md 5.6.
 * Contextual limits (before publication, before start-list close, etc.) are
 * enforced by the write handlers; this matrix answers only "may this role try?".
 */
export const PERMISSION_ACTIONS = [
  "view_races",
  "view_record_holder_names",
  "enter_manual_1500m_times",
  "enter_sprint_places",
  "enter_points_final_lap_order",
  "enter_finishing_order",
  "record_lap_gain_loss",
  "sign_off_results",
  "sign_off_record_flags",
  "reopen_official_to_corrected",
  "set_dnf_dsq_wbc",
  "set_rel",
  "set_dns",
  "set_wd",
  "set_dnq",
  "manage_start_list",
  "add_scratch_before_close",
  "add_scratch_after_close",
  "change_category_before_racing",
  "change_category_after_racing",
  "create_meeting",
  "edit_meeting_before_publication",
  "build_programme_before_publication",
  "change_distances_after_publication",
  "move_race_scheduled_start_list",
  "move_race_to_racing_or_provisional",
  "cancel_race",
  "delete_race",
  "invalidate_qr_token",
  "import_entries_or_records",
  "review_and_lock_records",
  "manage_officials_and_qr",
  "manage_meeting_branding",
  "print_export_results",
  "import_setup_bundle",
  "admin_demo_mode",
  "wipe_laptop",
  "access_audit_log",
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/**
 * Cell values from the SPEC.md 5.6 legend:
 * - yes: primary role may perform the action
 * - no: role may not
 * - override: PC acting in place of the primary role
 * - backstop: PC (or named backstop) when the primary role is unavailable
 */
export type PermissionAllowance = "yes" | "no" | "override" | "backstop";

type MatrixRow = Record<Role, PermissionAllowance>;

const N = "no" as const;
const Y = "yes" as const;
const O = "override" as const;
const B = "backstop" as const;

/**
 * Single source of truth for SPEC.md 5.6.
 * Columns: Race Secretary, Judge, Judge Referee, PC, Race Director, Live Screen, System Admin.
 */
export const PERMISSION_MATRIX: Record<PermissionAction, MatrixRow> = {
  view_races: {
    race_secretary: Y,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: Y,
    live_screen: Y,
    system_admin: Y,
  },
  /** Holder names are official-use only (SPEC.md 3.2 Record); live screen sees public fields. */
  view_record_holder_names: {
    race_secretary: Y,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: Y,
    live_screen: N,
    system_admin: Y,
  },
  enter_manual_1500m_times: {
    race_secretary: Y,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  enter_sprint_places: {
    race_secretary: N,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  enter_points_final_lap_order: {
    race_secretary: N,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  enter_finishing_order: {
    race_secretary: N,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  record_lap_gain_loss: {
    race_secretary: N,
    judge: N,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  sign_off_results: {
    race_secretary: N,
    judge: N,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  sign_off_record_flags: {
    race_secretary: N,
    judge: N,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  reopen_official_to_corrected: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  set_dnf_dsq_wbc: {
    race_secretary: N,
    judge: N,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  set_rel: {
    race_secretary: N,
    judge: N,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  set_dns: {
    race_secretary: N,
    judge: N,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  set_wd: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  set_dnq: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  manage_start_list: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: O,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  add_scratch_before_close: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  add_scratch_after_close: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  change_category_before_racing: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  change_category_after_racing: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  create_meeting: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: N,
    race_director: N,
    live_screen: N,
    system_admin: Y,
  },
  edit_meeting_before_publication: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: Y,
    live_screen: N,
    system_admin: Y,
  },
  build_programme_before_publication: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: Y,
    live_screen: N,
    system_admin: N,
  },
  change_distances_after_publication: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  move_race_scheduled_start_list: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: O,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  move_race_to_racing_or_provisional: {
    race_secretary: N,
    judge: Y,
    judge_referee: Y,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  cancel_race: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: Y,
    live_screen: N,
    system_admin: N,
  },
  delete_race: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: N,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  invalidate_qr_token: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: B,
    race_director: Y,
    live_screen: N,
    system_admin: Y,
  },
  import_entries_or_records: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: O,
    race_director: Y,
    live_screen: N,
    system_admin: N,
  },
  review_and_lock_records: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: N,
    live_screen: N,
    system_admin: N,
  },
  manage_officials_and_qr: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: Y,
    live_screen: N,
    system_admin: Y,
  },
  manage_meeting_branding: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: O,
    race_director: Y,
    live_screen: N,
    system_admin: Y,
  },
  print_export_results: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: O,
    race_director: Y,
    live_screen: N,
    system_admin: N,
  },
  import_setup_bundle: {
    race_secretary: Y,
    judge: N,
    judge_referee: N,
    pc: Y,
    race_director: Y,
    live_screen: N,
    system_admin: Y,
  },
  admin_demo_mode: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: N,
    race_director: N,
    live_screen: N,
    system_admin: Y,
  },
  wipe_laptop: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: N,
    race_director: N,
    live_screen: N,
    system_admin: Y,
  },
  access_audit_log: {
    race_secretary: N,
    judge: N,
    judge_referee: N,
    pc: N,
    race_director: N,
    live_screen: N,
    system_admin: Y,
  },
};

export type PermissionDecision =
  | {
      allowed: true;
      via: Role;
      allowance: Exclude<PermissionAllowance, "no">;
    }
  | { allowed: false };

function isGrant(allowance: PermissionAllowance): allowance is Exclude<PermissionAllowance, "no"> {
  return allowance === "yes" || allowance === "override" || allowance === "backstop";
}

/** Whether a single cell grants the action. */
export function allowanceGrants(allowance: PermissionAllowance): boolean {
  return isGrant(allowance);
}

/**
 * Evaluate an action against the caller's current roles.
 * Deny by default. Allowed if any held role grants the action.
 */
export function decidePermission(
  roles: readonly Role[],
  action: PermissionAction,
): PermissionDecision {
  const row = PERMISSION_MATRIX[action];
  if (!row) {
    return { allowed: false };
  }

  for (const role of roles) {
    const allowance = row[role];
    if (allowance !== undefined && isGrant(allowance)) {
      return { allowed: true, via: role, allowance };
    }
  }

  return { allowed: false };
}

/** Convenience boolean form of {@link decidePermission}. */
export function canPerform(roles: readonly Role[], action: PermissionAction): boolean {
  return decidePermission(roles, action).allowed;
}

export function isOfficialRole(value: string): value is OfficialRole {
  return (OFFICIAL_ROLES as readonly string[]).includes(value);
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}
