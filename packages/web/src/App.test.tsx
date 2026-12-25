import { APP_VERSION } from "@tcs/shared";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App", () => {
  it("renders the app title and health status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: "ok",
          version: APP_VERSION,
          uptime: 3.2,
        }),
      }),
    );

    render(<App />);

    expect(screen.getByRole("heading", { name: "Track Cycling System" })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("health-status")).toHaveTextContent("ok");
    });

    expect(screen.getByTestId("health-version")).toHaveTextContent(APP_VERSION);
    expect(screen.getByTestId("health-uptime")).toHaveTextContent("3.2s");
    expect(screen.getByRole("link", { name: "System Admin sign in" })).toHaveAttribute(
      "href",
      "/admin/login",
    );
    expect(screen.getByRole("link", { name: "Audit log" })).toHaveAttribute("href", "/admin/audit");
  });
});
