import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminSetupPage } from "./AdminSetupPage";

const meetingId = "00000000-0000-4000-8000-000000000001";
const officialId = "00000000-0000-4000-8000-000000000010";

vi.mock("../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchSetupStatus: vi.fn(),
  createMeeting: vi.fn(),
  createOfficial: vi.fn(),
  generateOfficialToken: vi.fn(),
  isApiError: () => false,
}));

import * as api from "../api";

afterEach(() => {
  vi.useRealTimers();
});

describe("AdminSetupPage dates", () => {
  it("offers today and tomorrow, so the first login code is not already out of date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2030, 1, 28, 9, 0));
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "system_admin",
      demoMode: false,
      demoRole: null,
    } as never);
    vi.mocked(api.fetchSetupStatus).mockResolvedValue({
      empty: true,
      meetingCount: 0,
      publicUrlConfigured: true,
    } as never);
    render(<AdminSetupPage />);
    expect(await screen.findByLabelText("Start date")).toHaveValue("2030-02-28");
    expect(screen.getByLabelText("End date")).toHaveValue("2030-03-01");
  });
});

describe("AdminSetupPage after an interrupted restore (#577)", () => {
  it.each([true, false])("interrupted %s: warns above the form only then", async (interrupted) => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "system_admin",
      demoMode: false,
      demoRole: null,
    } as never);
    vi.mocked(api.fetchSetupStatus).mockResolvedValue({
      empty: true,
      meetingCount: 0,
      demoMode: false,
      publicUrlConfigured: true,
      restoreInterrupted: interrupted,
    });
    render(<AdminSetupPage />);
    await screen.findByLabelText("Start date");
    expect(screen.queryAllByTestId("interrupted-restore-warning")).toHaveLength(
      interrupted ? 1 : 0,
    );
  });
});

describe("AdminSetupPage QR step", () => {
  it("offers print, copy link and open on this device", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "system_admin",
      demoMode: false,
      demoRole: null,
    } as never);
    vi.mocked(api.fetchSetupStatus).mockResolvedValue({
      empty: true,
      meetingCount: 0,
      publicUrlConfigured: true,
    } as never);
    vi.mocked(api.createMeeting).mockResolvedValue({ id: meetingId } as never);
    vi.mocked(api.createOfficial).mockResolvedValue({ id: officialId } as never);
    vi.mocked(api.generateOfficialToken).mockResolvedValue({
      name: "Synthetic Secretary",
      roles: ["race_secretary"],
      loginUrl: "https://tcs.example.test/login?t=synthetic",
      qrSvg: "<svg xmlns='http://www.w3.org/2000/svg'/>",
    } as never);

    render(<AdminSetupPage />);
    expect(await screen.findByTestId("setup-handoff-hint")).toHaveTextContent(
      "Race Secretary continues the setup",
    );
    fireEvent.click(await screen.findByText("Create meeting"));
    fireEvent.click(await screen.findByText("Add official"));
    expect(await screen.findByText("3. Hand out the login")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("generate-qr"));
    expect(await screen.findByTestId("qr-copy-link")).toBeInTheDocument();
    expect(screen.getByTestId("qr-open-here")).toHaveAttribute(
      "href",
      "https://tcs.example.test/login?t=synthetic",
    );
    expect(screen.getByText("Print")).toBeInTheDocument();
    expect(screen.getByTestId("qr-sign-in-warning")).toHaveTextContent(
      "signs this browser in as Synthetic Secretary",
    );
  });
});
