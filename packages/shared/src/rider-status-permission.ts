import type { RiderStatusCode } from "./contracts/start-list.js";
import type { PermissionAction } from "./permissions.js";

/** Map a start-list rider status code to its SPEC.md 5.6 permission action. */
export function permissionForRiderStatus(status: RiderStatusCode | null): PermissionAction | null {
  if (status === null) {
    return null;
  }
  switch (status) {
    case "DNS":
      return "set_dns";
    case "WD":
      return "set_wd";
    case "DNQ":
      return "set_dnq";
    case "DNF":
    case "DSQ":
    case "WBC":
      return "set_dnf_dsq_wbc";
    case "REL":
      return "set_rel";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}
