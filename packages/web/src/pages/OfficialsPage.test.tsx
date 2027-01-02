import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OfficialListItem } from "@tcs/shared";
import { LiveContext } from "../live/liveContext";
import { OfficialsPage } from "./OfficialsPage";

const meetingId = "00000000-0000-4000-8000-000000000001";

// Fixture dates are relative to now (AGENTS.md rule 7) so calendar rollovers cannot break CI.
const DAY_MS = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const issuedAtFixture = daysFromNow(-1).toISOString();
const expiresAtFixture = daysFromNow(30).toISOString();
const revokedAtFixture = daysFromNow(0).toISOString();

const judge: OfficialListItem = {
  id: "00000000-0000-4000-8000-000000000010",
  meetingId,
  personName: "Synthetic Judge",
  roles: ["judge"],
  isLiveScreen: false,
  token: {
    tokenId: "00000000-0000-4000-8000-000000000020",
    issuedAt: issuedAtFixture,
    expiresAt: expiresAtFixture,
    revokedAt: null,
    activeSessionCount: 1,
    lastSeenAt: null,
  },
};

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  fetchOfficials: vi.fn(),
  fetchIssuedCodes: vi.fn(),
  createOfficial: vi.fn(),
  generateOfficialToken: vi.fn(),
  revokeOfficialToken: vi.fn(),
  mintSlotCodes: vi.fn(),
  updateOfficial: vi.fn(),
  isApiError: (error: unknown) => typeof error === "object" && error !== null && "message" in error,
}));

import * as api from "../api";

describe("OfficialsPage confirmations", () => {
  beforeEach(() => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "sess-1",
      meetingId,
      officialId: judge.id,
      tokenId: judge.token!.tokenId,
      name: judge.personName,
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    });
    vi.mocked(api.fetchMeeting).mockResolvedValue({
      id: meetingId,
      name: "Synthetic Meeting",
      startDate: isoDate(daysFromNow(30)),
      endDate: isoDate(daysFromNow(31)),
      venue: "Track",
      trackLengthM: 250,
      level: "national",
      province: null,
      publishedAt: null,
      closedAt: null,
      startListUseRailSides: false,
      version: 0,
    });
    vi.mocked(api.fetchOfficials).mockResolvedValue({ officials: [judge] });
    vi.mocked(api.revokeOfficialToken).mockResolvedValue({
      tokenId: judge.token!.tokenId,
      revokedAt: revokedAtFixture,
      reissued: null,
    });
  });

  it("blocks saves, QR codes and slot codes while offline, and allows them after reconnect (#472)", async () => {
    const page = (offline: boolean) => (
      <LiveContext.Provider
        value={{
          status: offline ? "offline" : "connected",
          writesBlocked: offline,
          subscribe: () => () => undefined,
        }}
      >
        <OfficialsPage meetingId={meetingId} />
      </LiveContext.Provider>
    );
    const view = render(page(false));
    fireEvent.click(await screen.findByTestId(`official-reissue-${judge.id}`));
    const blocked = () =>
      [`official-reissue-${judge.id}`, "officials-confirm-accept", "slot-mint"].map(
        (id) => screen.getByTestId<HTMLButtonElement>(id).disabled,
      );
    expect(blocked()).toEqual([false, false, false]);

    view.rerender(page(true));
    expect(screen.getByTestId("offline-not-saved").textContent).toContain("Offline — not saved");
    expect(blocked()).toEqual([true, true, true]);
    fireEvent.click(screen.getByTestId("officials-confirm-accept"));
    expect(api.revokeOfficialToken).not.toHaveBeenCalled();

    view.rerender(page(false));
    expect(screen.queryByTestId("offline-not-saved")).toBeNull();
    fireEvent.click(screen.getByTestId("officials-confirm-accept"));
    await waitFor(() => expect(api.revokeOfficialToken).toHaveBeenCalledTimes(1));
  });

  it("asks for confirmation before revoke and cancels without calling the API", async () => {
    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");

    fireEvent.click(screen.getByTestId(`official-revoke-${judge.id}`));
    expect(screen.getByTestId("officials-confirm")).toBeInTheDocument();
    expect(screen.getByTestId("officials-confirm-own-session")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("officials-confirm-cancel"));
    expect(screen.queryByTestId("officials-confirm")).not.toBeInTheDocument();
    expect(api.revokeOfficialToken).not.toHaveBeenCalled();
  });

  it("revokes after confirmation", async () => {
    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");

    fireEvent.click(screen.getByTestId(`official-revoke-${judge.id}`));
    fireEvent.click(screen.getByTestId("officials-confirm-accept"));

    await waitFor(() => expect(api.revokeOfficialToken).toHaveBeenCalledTimes(1));
  });

  it("asks for confirmation before re-issue", async () => {
    vi.mocked(api.revokeOfficialToken).mockResolvedValue({
      tokenId: judge.token!.tokenId,
      revokedAt: revokedAtFixture,
      reissued: {
        id: "00000000-0000-4000-8000-000000000021",
        officialId: judge.id,
        meetingId,
        loginUrl: "https://example.test/login#t=x",
        qrSvg: "<svg></svg>",
        issuedAt: issuedAtFixture,
        expiresAt: expiresAtFixture,
        roles: ["judge"],
        name: judge.personName,
      },
    });

    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");

    fireEvent.click(screen.getByTestId(`official-reissue-${judge.id}`));
    expect(screen.getByText(/Re-issue the QR for Synthetic Judge/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("officials-confirm-cancel"));
    expect(api.revokeOfficialToken).not.toHaveBeenCalled();
  });

  it("shows a failed QR action under its own card, not at the top of the page", async () => {
    vi.mocked(api.generateOfficialToken).mockRejectedValue({ message: "Token service down" });
    vi.mocked(api.fetchOfficials).mockResolvedValue({
      officials: [{ ...judge, token: null }],
    });
    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");

    const qrButton = screen.getByTestId(`official-reissue-${judge.id}`);
    expect(qrButton).not.toHaveAttribute("aria-describedby");
    fireEvent.click(qrButton);

    const error = await screen.findByTestId(`official-error-${judge.id}`);
    expect(screen.getByTestId(`official-reissue-${judge.id}`)).toHaveAccessibleDescription(
      "Token service down",
    );
    expect(error).toHaveTextContent("Token service down");
    expect(screen.getByTestId("officials-list")).toContainElement(error);
  });

  it("shows a failed revoke inside the confirm panel", async () => {
    vi.mocked(api.revokeOfficialToken).mockRejectedValue({ message: "Revoke failed upstream" });
    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");

    fireEvent.click(screen.getByTestId(`official-revoke-${judge.id}`));
    const accept = screen.getByTestId("officials-confirm-accept");
    expect(accept).not.toHaveAttribute("aria-describedby");
    fireEvent.click(accept);

    const error = await screen.findByTestId("officials-confirm-error");
    expect(accept).toHaveAccessibleDescription("Revoke failed upstream");
    expect(error).toHaveTextContent("Revoke failed upstream");
    expect(screen.getByTestId("officials-confirm")).toContainElement(error);
  });

  it("describes Save by a failed save, and no longer once it is retried (#435)", async () => {
    vi.mocked(api.createOfficial).mockRejectedValueOnce({ message: "Save refused" });
    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");
    fireEvent.click(screen.getByRole("button", { name: "Add official" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Synthetic Clerk" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Race Secretary" }));
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).not.toHaveAttribute("aria-describedby");
    fireEvent.click(save);
    await waitFor(() => expect(save).toHaveAccessibleDescription("Save refused"));
    vi.mocked(api.createOfficial).mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(save);
    await waitFor(() => expect(save).not.toHaveAttribute("aria-describedby"));
  });

  it("shows the new code after a re-issue, even when it ends your own login", async () => {
    vi.mocked(api.revokeOfficialToken).mockResolvedValue({
      tokenId: judge.token!.tokenId,
      revokedAt: revokedAtFixture,
      reissued: {
        id: "00000000-0000-4000-8000-000000000021",
        officialId: judge.id,
        meetingId,
        loginUrl: "https://example.test/login#t=new",
        qrSvg: "<svg></svg>",
        issuedAt: issuedAtFixture,
        expiresAt: expiresAtFixture,
        roles: ["judge"],
        name: judge.personName,
      },
    });
    render(<OfficialsPage meetingId={meetingId} />);
    await screen.findByTestId("officials-list");
    vi.mocked(api.fetchAuthMe).mockRejectedValue({ message: "Authentication required" });

    fireEvent.click(screen.getByTestId(`official-reissue-${judge.id}`));
    fireEvent.click(screen.getByTestId("officials-confirm-accept"));

    const card = await screen.findByTestId("issued-code");
    expect(card).toHaveTextContent("New login code for Synthetic Judge");
    expect(card).toHaveTextContent("https://example.test/login#t=new");
    expect(screen.getByLabelText("Copy link for Synthetic Judge")).toBeInTheDocument();
  });
});
