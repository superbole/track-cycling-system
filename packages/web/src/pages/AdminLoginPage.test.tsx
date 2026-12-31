import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminLoginPage } from "./AdminLoginPage";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AdminLoginPage", () => {
  it("submits the password and redirects on success", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        kind: "system_admin",
        sessionId: "sess-1",
        roles: ["system_admin"],
        demoMode: false,
        demoRole: null,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, assign },
    });

    render(<AdminLoginPage />);

    await user.type(screen.getByTestId("admin-password"), "secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/admin/login",
        expect.objectContaining({ method: "POST" }),
      );
      expect(assign).toHaveBeenCalledWith("/admin");
    });
  });

  it("shows a clear message when admin login is disabled", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({
          error: { code: "admin_login_disabled", message: "System Admin login is not configured" },
        }),
      }),
    );

    render(<AdminLoginPage />);
    await user.type(screen.getByTestId("admin-password"), "secret");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByTestId("admin-login-error")).toHaveTextContent(
        "System Admin login is not configured on this server.",
      );
      expect(screen.getByTestId("admin-login-form")).toContainElement(
        screen.getByTestId("admin-login-error"),
      );
      expect(screen.getByRole("button", { name: "Sign in" })).toHaveAttribute(
        "aria-describedby",
        "admin-login-error",
      );
    });
  });
});
