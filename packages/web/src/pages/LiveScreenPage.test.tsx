import { LiveDisplayResponseSchema } from "@tcs/shared";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SPONSOR_ROTATE_MS } from "../components/LiveBranding";
import { liveBanner } from "../lib/liveDisplay";
import { LiveScreenPage } from "./LiveScreenPage";

vi.mock("../api", () => ({
  fetchLiveDisplay: vi.fn(),
  isApiError: (e: unknown) => typeof e === "object" && e !== null && "status" in e,
}));

import * as api from "../api";

afterEach(() => {
  vi.restoreAllMocks();
});

const row = (n: number, over: Record<string, unknown> = {}) => ({
  position: n,
  raceNumber: String(100 + n),
  name: `Rider ${100 + n}`,
  categoryId: "elite-men",
  categoryName: "Elite Men",
  provinceOrClub: "Club A",
  totalPoints: 10 - n,
  lastSprintPoints: n === 1 ? 5 : null,
  winnerTimeMs: null,
  status: null,
  recordFlag: "none",
  recordSignedOff: false,
  ...over,
});

const base = {
  eventNo: 4,
  discipline: "points",
  round: null,
  raceGroup: "Elite & U23 Men",
  categories: ["elite-men", "u23-men"],
  distanceValue: 10,
  distanceUnit: "km",
  status: "racing",
  cancelReason: null,
  sprintNo: 2,
  sprintCount: 4,
  overall: [row(1), row(2)],
  categoryGroups: null,
  recordCheckMessage: null,
};

const noBranding = {
  eventName: null,
  logoUrl: null,
  primaryColour: null,
  accentColour: null,
  primaryTextColour: null,
  sponsors: [],
};

function mockDisplay(
  race: Record<string, unknown> | null,
  nextRaces: unknown[] = [],
  branding: Record<string, unknown> = {},
) {
  vi.mocked(api.fetchLiveDisplay).mockResolvedValue(
    LiveDisplayResponseSchema.parse({
      meetingName: "Synthetic Meeting",
      branding: { ...noBranding, ...branding },
      race,
      nextRaces,
    }),
  );
}

describe("live screen branding (#273)", () => {
  afterEach(() => vi.useRealTimers());

  it("puts the brand colours on the header band only, never on the results", async () => {
    mockDisplay(base, [], {
      eventName: "Synthetic Track Cup",
      logoUrl: "/logo?v=1",
      primaryColour: "#102a5c",
      accentColour: "#ffd23f",
      primaryTextColour: "#ffffff",
    });
    render(<LiveScreenPage meetingId="m1" />);
    const band = await screen.findByTestId("live-brand");
    expect(screen.getByTestId("live-meeting").textContent).toBe("Synthetic Track Cup");
    expect(band.style.getPropertyValue("--live-bg")).toBe("#102a5c");
    expect(band.style.getPropertyValue("--live-accent")).toBe("#ffd23f");
    expect(screen.getByTestId("live-logo").getAttribute("src")).toBe("/logo?v=1");
    expect(band.contains(screen.getByTestId("live-table"))).toBe(false);
    expect(screen.getByTestId("live-screen").getAttribute("style")).toBeNull();
  });

  it("shows the plain meeting name and no strip when nothing is set", async () => {
    mockDisplay(base);
    render(<LiveScreenPage meetingId="m1" />);
    await screen.findByTestId("live-table");
    expect(screen.getByTestId("live-meeting").textContent).toBe("Synthetic Meeting");
    expect(screen.queryByTestId("live-brand")).toBeNull();
    expect(screen.queryByTestId("live-sponsors")).toBeNull();
  });

  it("takes turns between sponsors without reloading their images", async () => {
    vi.useFakeTimers();
    mockDisplay(null, [], {
      sponsors: [
        { name: "Sponsor One", imageUrl: "/1" },
        { name: "Sponsor Two", imageUrl: "/2" },
      ],
    });
    render(<LiveScreenPage meetingId="m1" />);
    await act(async () => {
      await Promise.resolve();
    });
    const images = screen.getByTestId("live-sponsors").querySelectorAll("img");
    const shown = () =>
      [...images].map((img) => img.isConnected && img.className.includes("--shown"));
    expect(shown()).toEqual([true, false]);
    act(() => vi.advanceTimersByTime(SPONSOR_ROTATE_MS));
    expect(shown()).toEqual([false, true]);
    act(() => vi.advanceTimersByTime(SPONSOR_ROTATE_MS));
    expect(shown()).toEqual([true, false]);
  });
});

describe("LiveScreenPage", () => {
  it("shows the amber provisional banner and running Points table with sprint number", async () => {
    mockDisplay(base, [
      {
        eventNo: 5,
        discipline: "scratch",
        round: null,
        raceGroup: "Elite Men",
        startTime: null,
        status: "scheduled",
      },
    ]);
    render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getByTestId("live-banner")).toBeTruthy());
    expect(screen.getByTestId("live-banner").className).toContain("provisional");
    expect(screen.getByTestId("live-meeting").textContent).toBe("Synthetic Meeting");
    expect(screen.getByTestId("live-race-title").textContent).toBe("Points Race · Elite & U23 Men");
    expect(screen.getByTestId("live-sprint").textContent).toBe("After sprint 2 of 4");
    const table = screen.getByTestId("live-table");
    expect(within(table).getByText("Rider 101")).toBeTruthy();
    expect(within(table).getByText("+5")).toBeTruthy();
    expect(screen.getByTestId("live-next").textContent).toContain("Scratch Race");
    expect(document.body.textContent?.toLowerCase()).not.toContain("csa");
    expect(vi.mocked(api.fetchLiveDisplay)).toHaveBeenCalledWith("m1", undefined);
  });

  it("pages long lists on the big screen and scrolls them whole on a phone", async () => {
    const many = Array.from({ length: 25 }, (_, i) => row(i + 1));
    const original = window.matchMedia;
    const stub = (matches: boolean) =>
      (window.matchMedia = vi.fn().mockImplementation(() => ({
        matches,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })) as unknown as typeof window.matchMedia);

    stub(true);
    mockDisplay({ ...base, overall: many });
    const big = render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getByTestId("live-page-indicator")).toBeTruthy());
    expect(screen.getByTestId("live-page-indicator").textContent).toBe("Page 1 of 3");
    expect(within(screen.getByTestId("live-table")).getAllByRole("row")).toHaveLength(11);
    big.unmount();

    stub(false);
    mockDisplay({ ...base, overall: many });
    render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getByTestId("live-table")).toBeTruthy());
    expect(screen.queryByTestId("live-page-indicator")).toBeNull();
    expect(within(screen.getByTestId("live-table")).getAllByRole("row")).toHaveLength(26);
    window.matchMedia = original;
  });

  it("shows the category split only when the server sends it, with no U23 places", async () => {
    mockDisplay({
      ...base,
      status: "provisional",
      categoryGroups: [
        { categoryId: "elite-men", name: "Elite Men", rows: [row(1)] },
        {
          categoryId: "junior-men",
          name: "Junior Men",
          rows: [row(2, { categoryId: "junior-men" })],
        },
      ],
    });
    render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getAllByTestId("live-table")).toHaveLength(2));
    expect(screen.getByText("Junior Men", { selector: "caption" })).toBeTruthy();
    expect(screen.getByTestId("live-banner").textContent).toBe("PROVISIONAL");
  });

  it("shows record banner awaiting sign-off and the not-checked message", async () => {
    mockDisplay({
      ...base,
      discipline: "1500m",
      status: "provisional",
      categories: ["elite-men"],
      sprintNo: null,
      sprintCount: null,
      overall: [row(1, { winnerTimeMs: 93_440, recordFlag: "national_broken", totalPoints: null })],
      recordCheckMessage: "Not checked against records",
    });
    render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getByTestId("live-record")).toBeTruthy());
    expect(screen.getByTestId("live-record").textContent).toContain("awaiting sign-off");
    expect(screen.getByTestId("live-winner-time").textContent).toContain("1:33.44");
    expect(screen.getByTestId("live-record-check").textContent).toBe("Not checked against records");
  });

  it("shows the cancelled banner with its reason and the empty state with no race", async () => {
    mockDisplay({ ...base, status: "cancelled", cancelReason: "Rain", overall: [] });
    const { unmount } = render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() =>
      expect(screen.getByTestId("live-banner").textContent).toBe("CANCELLED: Rain"),
    );
    expect(screen.queryByTestId("live-table")).toBeNull();
    unmount();

    mockDisplay(null);
    render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getByText("No race to show yet")).toBeTruthy());
    expect(screen.getByTestId("live-next-empty")).toBeTruthy();
  });

  it("shows an error notice when loading fails", async () => {
    vi.mocked(api.fetchLiveDisplay).mockRejectedValue({ status: 401 });
    render(<LiveScreenPage meetingId="m1" />);
    await waitFor(() => expect(screen.getByTestId("live-error")).toBeTruthy());
  });
});

describe("liveBanner", () => {
  it("maps each state", () => {
    expect(liveBanner("official", null)).toEqual({ text: "OFFICIAL", tone: "official" });
    expect(liveBanner("corrected", null).tone).toBe("corrected");
    expect(liveBanner("scheduled", null).tone).toBe("pending");
  });
});
