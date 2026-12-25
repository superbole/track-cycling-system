import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DemoRoleBanner } from "./DemoRoleBanner";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DemoRoleBanner", () => {
  it("switches demo role through the admin API", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          kind: "system_admin",
          sessionId: "sess-1",
          roles: ["system_admin"],
          demoMode: true,
          demoRole: "judge",
        }),
      }),
    );

    render(<DemoRoleBanner demoRole={null} onChanged={onChanged} />);

    expect(screen.getByTestId("demo-banner")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Switch role"), "judge");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledWith("judge");
    });
  });
});
