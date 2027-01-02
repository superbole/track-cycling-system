import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { expectInlineError } from "../../test/expectInlineError";
import { RecordsPage } from "./RecordsPage";

const meetingId = "00000000-0000-4000-8000-000000000001";

vi.mock("../../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  isApiError: () => false,
}));
vi.mock("../../api/recordsApi", () => ({
  fetchRecords: vi.fn(),
  lockMeetingRecords: vi.fn(),
  isRecordsApiError: () => false,
}));

import * as api from "../../api";
import * as recordsApi from "../../api/recordsApi";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.resetAllMocks();
});

function record(id: string, gender: "M" | "W", scope: "national" | "provincial") {
  return {
    id,
    scope,
    province: null,
    gender,
    recordCategory: "Elite",
    discipline: "1500m" as const,
    timeMs: 100000,
    holderName: null,
    location: null,
    dateSet: null,
    locked: false,
    sourceFile: "records.csv",
  };
}

describe("RecordsPage", () => {
  it("shows readable gender, scope and 1500 heading", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "s",
      meetingId,
      officialId: "o",
      tokenId: "t",
      name: "Official",
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    } as never);
    vi.mocked(api.fetchMeeting).mockResolvedValue({ name: "Test meeting" } as never);
    vi.mocked(recordsApi.fetchRecords).mockResolvedValue({
      allLocked: false,
      records: [record("1", "M", "national"), record("2", "W", "provincial")],
    });

    render(<RecordsPage meetingId={meetingId} />);

    expect(await screen.findByRole("heading", { name: "1500 records" })).toBeInTheDocument();
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByText("Men")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("National")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Women")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Provincial")).toBeInTheDocument();
  });

  it("describes the lock button by a failed lock (#435)", async () => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "s",
      meetingId,
      officialId: "o",
      tokenId: "t",
      name: "Official",
      roles: ["pc"],
      tokenRoles: ["pc"],
    } as never);
    vi.mocked(api.fetchMeeting).mockResolvedValue({ name: "Test meeting" } as never);
    vi.mocked(recordsApi.fetchRecords).mockResolvedValue({
      allLocked: false,
      records: [record("1", "M", "national")],
    });
    vi.mocked(recordsApi.lockMeetingRecords).mockRejectedValue(new Error("down"));
    vi.stubGlobal("confirm", () => true);

    render(<RecordsPage meetingId={meetingId} />);
    const lock = await screen.findByRole("button", { name: "Lock all records (PC)" });
    expect(lock).not.toHaveAttribute("aria-describedby");
    fireEvent.click(lock);
    await waitFor(() => expect(lock).toHaveAccessibleDescription("Lock failed"));
    expectInlineError(screen.getByTestId("records-lock-error"), lock);
  });
});
