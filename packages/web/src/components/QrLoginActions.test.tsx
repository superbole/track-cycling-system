import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QrLoginActions } from "./QrLoginActions";

const loginUrl = "https://tcs.example.test/login?t=synthetic";

describe("QrLoginActions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies the link and confirms", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<QrLoginActions loginUrl={loginUrl} who="Synthetic Judge" />);
    fireEvent.click(screen.getByTestId("qr-copy-link"));
    await waitFor(() => expect(screen.getByTestId("qr-copy-status")).toHaveTextContent("Copied"));
    expect(writeText).toHaveBeenCalledWith(loginUrl);
  });

  it("reports a copy failure", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    render(<QrLoginActions loginUrl={loginUrl} who="Synthetic Judge" />);
    fireEvent.click(screen.getByTestId("qr-copy-link"));
    await waitFor(() =>
      expect(screen.getByTestId("qr-copy-status")).toHaveTextContent("Could not copy"),
    );
  });

  it("opens the link in a new tab and warns about signing in", () => {
    render(<QrLoginActions loginUrl={loginUrl} who="Synthetic Judge" />);
    const link = screen.getByTestId("qr-open-here");
    expect(link).toHaveAttribute("href", loginUrl);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute(
      "aria-label",
      "Open on this device as Synthetic Judge, opens in a new tab",
    );
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(screen.getByText(/signs this browser in as Synthetic Judge/)).toBeInTheDocument();
  });

  it("omits the warning when the caller shows it once", () => {
    render(<QrLoginActions loginUrl={loginUrl} who="Synthetic Judge" showWarning={false} />);
    expect(screen.queryByTestId("qr-sign-in-warning")).not.toBeInTheDocument();
    expect(screen.getByTestId("qr-copy-link")).toHaveAttribute(
      "aria-label",
      "Copy login link for Synthetic Judge",
    );
  });
});
