import { BrandingResponseSchema, type AuthMeResponse } from "@tcs/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrandingPage } from "./BrandingPage";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchBranding: vi.fn(),
  putBranding: vi.fn(),
  putBrandingLogo: vi.fn(),
  addBrandingSponsor: vi.fn(),
  changeBrandingSponsor: vi.fn(),
  isApiError: (e: unknown) => typeof e === "object" && e !== null && "status" in e,
}));

import * as api from "../api";

const meetingId = "00000000-0000-4000-8000-0000000000aa";
const sponsor = (n: number) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  name: `Sponsor ${n}`,
  displayOrder: n - 1,
  imageUrl: `/image-${n}`,
});
const branding = (over: Record<string, unknown> = {}) =>
  BrandingResponseSchema.parse({
    meetingId,
    version: 3,
    eventName: "Synthetic Cup",
    logoUrl: null,
    primaryColour: null,
    accentColour: null,
    primaryTextColour: null,
    accentTextColour: null,
    sponsors: [sponsor(1), sponsor(2)],
    ...over,
  });
const auth = (role: string) =>
  ({ kind: "official", meetingId, roles: [role] }) as unknown as AuthMeResponse;
const button = (testId: string) => screen.getByTestId(testId) as HTMLButtonElement;
const change = (testId: string, value: string) =>
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
const pick = (testId: string, file: File) =>
  fireEvent.change(screen.getByTestId(testId), { target: { files: [file] } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.fetchAuthMe).mockResolvedValue(auth("race_secretary"));
  vi.mocked(api.fetchBranding).mockResolvedValue(branding());
});

describe("BrandingPage (#272)", () => {
  it("is closed to a Judge", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue(auth("judge"));
    render(<BrandingPage meetingId={meetingId} />);
    expect((await screen.findByRole("alert")).textContent).toContain("cannot change");
  });

  it("previews the colours and blocks a pair that is too close", async () => {
    vi.mocked(api.putBranding).mockResolvedValue(branding({ version: 4 }));
    render(<BrandingPage meetingId={meetingId} />);
    fireEvent.click(await screen.findByTestId("branding-use-colours"));
    change("branding-primary", "#101010");
    change("branding-accent", "#181818");
    expect(screen.getByTestId("branding-contrast").textContent).toContain("too close");
    expect(button("branding-save-details").disabled).toBe(true);
    change("branding-accent", "#ffd400");
    expect(screen.getByTestId("branding-preview").textContent).toBe("Synthetic Cup");
    fireEvent.click(button("branding-save-details"));
    await screen.findByTestId("branding-details-saved");
    const [, input, version] = vi.mocked(api.putBranding).mock.calls[0]!;
    expect(input).toEqual({
      eventName: "Synthetic Cup",
      primaryColour: "#101010",
      accentColour: "#ffd400",
    });
    expect(version).toBe(3);
  });

  it("refuses an SVG or a large file before sending it", async () => {
    render(<BrandingPage meetingId={meetingId} />);
    await screen.findByTestId("branding-logo-file");
    pick("branding-logo-file", new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));
    fireEvent.click(button("branding-save-logo"));
    expect((await screen.findByTestId("branding-logo-error")).textContent).toContain("PNG");
    pick(
      "branding-logo-file",
      new File([new Uint8Array(256 * 1024 + 1)], "big.png", { type: "image/png" }),
    );
    fireEvent.click(button("branding-save-logo"));
    await waitFor(() =>
      expect(screen.getByTestId("branding-logo-error").textContent).toContain("256 KiB"),
    );
    expect(api.putBrandingLogo).not.toHaveBeenCalled();
  });

  it("moves a sponsor, and retries an unanswered save with the same key", async () => {
    vi.mocked(api.changeBrandingSponsor)
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(branding({ version: 4, sponsors: [sponsor(2), sponsor(1)] }));
    render(<BrandingPage meetingId={meetingId} />);
    const up = await screen.findByRole("button", { name: "Move Sponsor 2 up" });
    fireEvent.click(up);
    await screen.findByTestId("branding-sponsors-error");
    fireEvent.click(up);
    await screen.findByTestId("branding-sponsors-saved");
    const [first, second] = vi.mocked(api.changeBrandingSponsor).mock.calls;
    expect(first![2]).toEqual({ displayOrder: 0 });
    expect(second![4]).toBe(first![4]);
  });

  it("keeps what was typed on a conflict and saves over the new version", async () => {
    render(<BrandingPage meetingId={meetingId} />);
    await screen.findByTestId("branding-event-name");
    change("branding-event-name", "My Cup");
    vi.mocked(api.putBranding).mockRejectedValueOnce({ status: 409, code: "version_conflict" });
    vi.mocked(api.fetchBranding).mockResolvedValue(branding({ version: 7, eventName: "Theirs" }));
    fireEvent.click(button("branding-save-details"));
    await screen.findByTestId("branding-details-error");
    const field = screen.getByTestId("branding-event-name") as HTMLInputElement;
    expect(field.value).toBe("My Cup");
    vi.mocked(api.putBranding).mockResolvedValueOnce(branding({ version: 8 }));
    fireEvent.click(button("branding-save-details"));
    await waitFor(() => expect(api.putBranding).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.putBranding).mock.calls[1]![2]).toBe(7);
  });
});
