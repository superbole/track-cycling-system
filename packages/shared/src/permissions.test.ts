import { describe, expect, it } from "vitest";
import {
  OFFICIAL_ROLES,
  PERMISSION_ACTIONS,
  PERMISSION_MATRIX,
  ROLES,
  SYSTEM_ADMIN_ROLE,
  allowanceGrants,
  canPerform,
  decidePermission,
  isOfficialRole,
  isRole,
  type PermissionAction,
  type Role,
} from "./permissions.js";

/** Expected grants from SPEC.md 5.6 (role → actions that are not "no"). */
const EXPECTED_GRANTS: Record<Role, readonly PermissionAction[]> = {
  race_secretary: [
    "view_races",
    "view_record_holder_names",
    "enter_manual_1500m_times",
    "set_wd",
    "set_dnq",
    "manage_start_list",
    "add_scratch_before_close",
    "change_category_before_racing",
    "edit_meeting_before_publication",
    "build_programme_before_publication",
    "move_race_scheduled_start_list",
    "cancel_race",
    "invalidate_qr_token",
    "import_entries_or_records",
    "manage_officials_and_qr",
    "manage_meeting_branding",
    "print_export_results",
    "import_setup_bundle",
  ],
  judge: [
    "view_races",
    "view_record_holder_names",
    "enter_manual_1500m_times",
    "enter_sprint_places",
    "enter_points_final_lap_order",
    "enter_finishing_order",
    "move_race_to_racing_or_provisional",
  ],
  judge_referee: [
    "view_races",
    "view_record_holder_names",
    "enter_manual_1500m_times",
    "enter_sprint_places",
    "enter_points_final_lap_order",
    "enter_finishing_order",
    "record_lap_gain_loss",
    "sign_off_results",
    "sign_off_record_flags",
    "set_dnf_dsq_wbc",
    "set_rel",
    "set_dns",
    "move_race_to_racing_or_provisional",
  ],
  pc: [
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
    "edit_meeting_before_publication",
    "build_programme_before_publication",
    "change_distances_after_publication",
    "move_race_scheduled_start_list",
    "move_race_to_racing_or_provisional",
    "cancel_race",
    "invalidate_qr_token",
    "import_entries_or_records",
    "review_and_lock_records",
    "manage_officials_and_qr",
    "manage_meeting_branding",
    "print_export_results",
    "import_setup_bundle",
  ],
  race_director: [
    "view_races",
    "view_record_holder_names",
    "edit_meeting_before_publication",
    "build_programme_before_publication",
    "cancel_race",
    "invalidate_qr_token",
    "import_entries_or_records",
    "manage_officials_and_qr",
    "manage_meeting_branding",
    "print_export_results",
    "import_setup_bundle",
  ],
  live_screen: ["view_races"],
  system_admin: [
    "view_races",
    "view_record_holder_names",
    "create_meeting",
    "edit_meeting_before_publication",
    "invalidate_qr_token",
    "manage_officials_and_qr",
    "manage_meeting_branding",
    "import_setup_bundle",
    "admin_demo_mode",
    "wipe_laptop",
    "access_audit_log",
  ],
};

const SYSTEM_ADMIN_ONLY: readonly PermissionAction[] = [
  "create_meeting",
  "admin_demo_mode",
  "wipe_laptop",
  "access_audit_log",
];

const PC_OVERRIDE_ACTIONS: readonly PermissionAction[] = [
  "manage_start_list",
  "move_race_scheduled_start_list",
  "import_entries_or_records",
  "manage_meeting_branding",
  "print_export_results",
];

const PC_BACKSTOP_ACTIONS: readonly PermissionAction[] = ["invalidate_qr_token"];

describe("PERMISSION_MATRIX (SPEC.md 5.6)", () => {
  it("defines every action and every role cell", () => {
    expect(PERMISSION_ACTIONS.length).toBe(38);
    for (const action of PERMISSION_ACTIONS) {
      const row = PERMISSION_MATRIX[action];
      expect(row).toBeDefined();
      for (const role of ROLES) {
        expect(row[role]).toMatch(/^(yes|no|override|backstop)$/);
      }
    }
  });

  it("matches the expected grant set for each role", () => {
    for (const role of ROLES) {
      const granted = PERMISSION_ACTIONS.filter((action) =>
        allowanceGrants(PERMISSION_MATRIX[action][role]),
      );
      expect(granted, role).toEqual([...EXPECTED_GRANTS[role]]);
    }
  });

  it("denies every non-view action for live_screen (read-only)", () => {
    for (const action of PERMISSION_ACTIONS) {
      if (action === "view_races") {
        expect(canPerform(["live_screen"], action)).toBe(true);
      } else {
        expect(canPerform(["live_screen"], action), action).toBe(false);
      }
    }
  });

  it("reserves audit log, wipe, demo mode and create meeting for System Admin only", () => {
    for (const action of SYSTEM_ADMIN_ONLY) {
      for (const role of OFFICIAL_ROLES) {
        expect(canPerform([role], action), `${role} ${action}`).toBe(false);
      }
      expect(canPerform([SYSTEM_ADMIN_ROLE], action)).toBe(true);
    }
  });

  it("marks PC override cells as override (not yes)", () => {
    for (const action of PC_OVERRIDE_ACTIONS) {
      expect(PERMISSION_MATRIX[action].pc).toBe("override");
      expect(canPerform(["pc"], action)).toBe(true);
    }
  });

  it("marks PC backstop for QR invalidation", () => {
    for (const action of PC_BACKSTOP_ACTIONS) {
      expect(PERMISSION_MATRIX[action].pc).toBe("backstop");
      expect(canPerform(["pc"], action)).toBe(true);
    }
  });

  it("lets Judge, Judge Referee and PC move a race to racing or provisional (D17)", () => {
    expect(canPerform(["judge"], "move_race_to_racing_or_provisional")).toBe(true);
    expect(canPerform(["judge_referee"], "move_race_to_racing_or_provisional")).toBe(true);
    expect(canPerform(["pc"], "move_race_to_racing_or_provisional")).toBe(true);
    expect(canPerform(["race_secretary"], "move_race_to_racing_or_provisional")).toBe(false);
    expect(canPerform(["race_director"], "move_race_to_racing_or_provisional")).toBe(false);
    expect(canPerform(["live_screen"], "move_race_to_racing_or_provisional")).toBe(false);
    expect(canPerform(["system_admin"], "move_race_to_racing_or_provisional")).toBe(false);
  });

  it("denies delete_race for every role", () => {
    for (const role of ROLES) {
      expect(canPerform([role], "delete_race"), role).toBe(false);
    }
  });

  it("allows only PC to shorten distances after publication", () => {
    expect(canPerform(["pc"], "change_distances_after_publication")).toBe(true);
    for (const role of ROLES) {
      if (role === "pc") continue;
      expect(canPerform([role], "change_distances_after_publication"), role).toBe(false);
    }
  });

  it("allows PC-only reopen of official results", () => {
    expect(canPerform(["pc"], "reopen_official_to_corrected")).toBe(true);
    for (const role of ROLES) {
      if (role === "pc") continue;
      expect(canPerform([role], "reopen_official_to_corrected"), role).toBe(false);
    }
  });
});

describe("decidePermission / canPerform", () => {
  it("denies when the caller has no roles", () => {
    expect(canPerform([], "view_races")).toBe(false);
    expect(decidePermission([], "view_races")).toEqual({ allowed: false });
  });

  it("allows when any held role grants the action", () => {
    const decision = decidePermission(["live_screen", "judge"], "enter_sprint_places");
    expect(decision).toEqual({
      allowed: true,
      via: "judge",
      allowance: "yes",
    });
  });

  it("reports override when PC is the granting role", () => {
    expect(decidePermission(["pc"], "manage_start_list")).toEqual({
      allowed: true,
      via: "pc",
      allowance: "override",
    });
  });

  it("denies by default for an unknown role string cast as Role", () => {
    const fake = "commentator" as Role;
    expect(canPerform([fake], "view_races")).toBe(false);
  });
});

describe("isOfficialRole / isRole", () => {
  it("accepts every official role and rejects system_admin for isOfficialRole", () => {
    for (const role of OFFICIAL_ROLES) {
      expect(isOfficialRole(role)).toBe(true);
    }
    expect(isOfficialRole(SYSTEM_ADMIN_ROLE)).toBe(false);
    expect(isOfficialRole("commentator")).toBe(false);
  });

  it("accepts every Role including system_admin", () => {
    for (const role of ROLES) {
      expect(isRole(role)).toBe(true);
    }
    expect(isRole("commentator")).toBe(false);
  });
});

describe("decidePermission — unknown action", () => {
  it("denies an action that is not in the matrix", () => {
    expect(decidePermission(["race_secretary"], "not_an_action" as PermissionAction)).toEqual({
      allowed: false,
    });
  });
});
