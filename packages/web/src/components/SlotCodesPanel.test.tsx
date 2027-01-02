import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SLOT_CODE_LABEL_HINT } from "@tcs/shared";
import { SlotCodesPanel } from "./SlotCodesPanel";

vi.mock("../api", () => ({
  fetchIssuedCodes: vi.fn(),
  mintSlotCodes: vi.fn(),
  revokeOfficialToken: vi.fn(),
  isApiError: (error: unknown) => typeof error === "object" && error !== null && "message" in error,
}));

import * as api from "../api";

const meetingId = "00000000-0000-4000-8000-000000000001";
const DAY_MS = 86_400_000;

function issued(id: string, label: string | null) {
  return {
    id,
    officialId: "00000000-0000-4000-8000-0000000000aa",
    meetingId,
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
    loginUrl: `https://tcs.example.test/login?t=${id}`,
    roles: ["judge" as const],
    name: null,
    qrSvg: "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
    label,
  };
}

describe("SlotCodesPanel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("shows the POPIA hint and mints codes with labels", async () => {
    vi.mocked(api.mintSlotCodes).mockResolvedValue({
      codes: [
        issued("00000000-0000-4000-8000-000000000101", "Judge 1"),
        issued("00000000-0000-4000-8000-000000000102", null),
      ],
    });
    render(<SlotCodesPanel meetingId={meetingId} />);
    expect(screen.getByTestId("slot-label-hint").textContent).toBe(SLOT_CODE_LABEL_HINT);

    fireEvent.change(screen.getByLabelText(/Number of slots/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Label for slot 1"), { target: { value: " Judge 1 " } });
    fireEvent.click(screen.getByTestId("slot-mint"));

    await waitFor(() => expect(screen.getAllByTestId("slot-code")).toHaveLength(2));
    expect(vi.mocked(api.mintSlotCodes).mock.calls[0]![1]).toEqual({
      role: "judge",
      slots: 2,
      labels: ["Judge 1", null],
    });
    expect(screen.getAllByTestId("qr-copy-link")).toHaveLength(2);
  });

  it("re-issues one slot after confirmation and keeps its label", async () => {
    vi.mocked(api.mintSlotCodes).mockResolvedValue({
      codes: [issued("00000000-0000-4000-8000-000000000101", "Judge 1")],
    });
    vi.mocked(api.revokeOfficialToken).mockResolvedValue({
      revoked: true,
      reissued: issued("00000000-0000-4000-8000-000000000201", null),
    } as never);
    render(<SlotCodesPanel meetingId={meetingId} />);
    fireEvent.click(screen.getByTestId("slot-mint"));
    await screen.findByTestId("slot-code");

    fireEvent.click(screen.getByTestId("slot-reissue"));
    fireEvent.click(screen.getByTestId("slot-reissue-accept"));

    await waitFor(() =>
      expect(screen.getByText(/t=00000000-0000-4000-8000-000000000201/)).toBeTruthy(),
    );
    expect(vi.mocked(api.revokeOfficialToken).mock.calls[0]![0]).toBe(
      "00000000-0000-4000-8000-000000000101",
    );
    expect(screen.getByText("Judge 1")).toBeTruthy();
  });

  it("shows an error when minting fails", async () => {
    vi.mocked(api.mintSlotCodes).mockRejectedValue({ message: "Not allowed" });
    render(<SlotCodesPanel meetingId={meetingId} />);
    fireEvent.click(screen.getByTestId("slot-mint"));
    expect((await screen.findByTestId("slot-error")).textContent).toBe("Not allowed");
  });

  it("shows issued codes on request: a QR only for an unused code and the live screen", async () => {
    const unused = issued("00000000-0000-4000-8000-000000000301", "Judge 1");
    const live = issued("00000000-0000-4000-8000-000000000303", null);
    vi.mocked(api.fetchIssuedCodes).mockResolvedValue({
      codes: [
        {
          ...unused,
          status: "unused",
          claimedAt: null,
          lastSeenAt: null,
          login: { loginUrl: unused.loginUrl, qrSvg: unused.qrSvg },
        },
        {
          ...issued("00000000-0000-4000-8000-000000000302", "Judge 2"),
          status: "in_use",
          claimedAt: new Date().toISOString(),
          lastSeenAt: null,
          login: null,
        },
      ],
      liveScreen: { ...live, roles: ["live_screen"] },
    });
    render(<SlotCodesPanel meetingId={meetingId} />);
    expect(api.fetchIssuedCodes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("slot-show-issued"));

    await waitFor(() => expect(screen.getAllByTestId("slot-code")).toHaveLength(2));
    const [first, second] = screen.getAllByTestId("slot-code");
    expect(first!.textContent).toContain(unused.loginUrl);
    expect(second!.textContent).toContain("In use since");
    expect(second!.querySelector("img")).toBeNull();
    expect(second).toHaveClass("no-print");
    expect(screen.getByTestId("live-screen-code").textContent).toContain(live.loginUrl);
    // A code in use can still be re-issued, for a lost phone.
    expect(screen.getAllByTestId("slot-reissue")).toHaveLength(2);
  });

  it("says so when the issued codes cannot be loaded", async () => {
    vi.mocked(api.fetchIssuedCodes).mockRejectedValue({ message: "Not now" });
    render(<SlotCodesPanel meetingId={meetingId} />);
    fireEvent.click(screen.getByTestId("slot-show-issued"));
    expect((await screen.findByTestId("slot-error")).textContent).toBe("Not now");
  });
});
