import { describe, expect, it } from "vitest";
import { permissionForRiderStatus } from "./rider-status-permission.js";

describe("permissionForRiderStatus", () => {
  it("maps status codes to permission actions", () => {
    expect(permissionForRiderStatus("DNS")).toBe("set_dns");
    expect(permissionForRiderStatus("WD")).toBe("set_wd");
    expect(permissionForRiderStatus("DNQ")).toBe("set_dnq");
    expect(permissionForRiderStatus("DNF")).toBe("set_dnf_dsq_wbc");
    expect(permissionForRiderStatus("REL")).toBe("set_rel");
    expect(permissionForRiderStatus(null)).toBeNull();
  });
});
