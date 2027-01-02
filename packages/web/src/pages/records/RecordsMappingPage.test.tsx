import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordTimesFor } from "../../lib/recordsMappingDisplay";
import { expectInlineError } from "../../test/expectInlineError";
import { RecordsMappingPage } from "./RecordsMappingPage";

const meetingId = "11111111-1111-4111-8111-111111111111";

vi.mock("../../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  isApiError: (error: unknown) => typeof error === "object" && error !== null && "message" in error,
}));
vi.mock("../../api/recordsApi", () => ({
  fetchRecordsMapping: vi.fn(),
  fetchRecords: vi.fn(),
  saveRecordsMapping: vi.fn(),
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

function rec(gender: "M" | "W", recordCategory: string, timeMs: number, scope = "national") {
  return {
    id: crypto.randomUUID(),
    scope,
    province: null,
    gender,
    recordCategory,
    discipline: "1500m" as const,
    timeMs,
    location: null,
    dateSet: null,
    locked: false,
    sourceFile: "synthetic.csv",
  };
}

describe("RecordsMappingPage gender visibility", () => {
  beforeEach(() => {
    vi.mocked(api.fetchAuthMe).mockResolvedValue({
      kind: "official",
      sessionId: "s",
      meetingId,
      officialId: "22222222-2222-4222-8222-222222222222",
      tokenId: "t",
      name: "Synthetic Official",
      roles: ["race_secretary"],
      tokenRoles: ["race_secretary"],
    } as never);
    vi.mocked(api.fetchMeeting).mockResolvedValue({ name: "Synthetic Meeting" } as never);
    vi.mocked(recordsApi.fetchRecords).mockResolvedValue({
      allLocked: false,
      records: [rec("M", "Elite", 110000), rec("W", "Elite", 125000), rec("M", "45–49", 120000)],
    } as never);
    vi.mocked(recordsApi.fetchRecordsMapping).mockResolvedValue({
      allLocked: false,
      version: 3,
      availableRecordCategories: { M: ["Elite", "45–49"], W: ["Elite", "Open Masters"] },
      mappings: [
        {
          categoryId: "elite-men",
          categoryName: "Elite",
          gender: "M",
          defaultRecordCategory: "Elite",
          recordCategory: "Elite",
        },
        {
          categoryId: "elite-women",
          categoryName: "Elite",
          gender: "W",
          defaultRecordCategory: "Elite",
          recordCategory: "Elite",
        },
      ],
    } as never);
    vi.mocked(recordsApi.saveRecordsMapping).mockResolvedValue({} as never);
  });

  it("explains gender rule, shows Gender column and record times per row", async () => {
    render(<RecordsMappingPage meetingId={meetingId} />);
    expect(await screen.findByTestId("mapping-gender-note")).toHaveTextContent(
      /Cross-gender mapping is not possible/,
    );
    expect(screen.getByRole("columnheader", { name: "Gender" })).toBeInTheDocument();
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByText("Men")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("National 1:50")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Women")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("National 2:05")).toBeInTheDocument();
  });

  it("offers each row only its own gender's record categories", async () => {
    render(<RecordsMappingPage meetingId={meetingId} />);
    const men = await screen.findByLabelText("Record category for Elite (Men)");
    const women = screen.getByLabelText("Record category for Elite (Women)");
    const labels = (el: HTMLElement) =>
      within(el)
        .getAllByRole("option")
        .map((o) => o.textContent);
    expect(labels(men)).toEqual(["— Excluded —", "Elite (Men's records)", "45–49 (Men's records)"]);
    expect(labels(women)).toEqual([
      "— Excluded —",
      "Elite (Women's records)",
      "Open Masters (Women's records)",
    ]);
  });

  it("saves each row with its own gender's selection", async () => {
    const user = userEvent.setup();
    render(<RecordsMappingPage meetingId={meetingId} />);
    const men = await screen.findByLabelText("Record category for Elite (Men)");
    const women = screen.getByLabelText("Record category for Elite (Women)");
    await user.selectOptions(men, "45–49");
    await user.selectOptions(women, "Open Masters");
    await user.click(screen.getByRole("button", { name: "Save mapping" }));
    await waitFor(() => expect(recordsApi.saveRecordsMapping).toHaveBeenCalled());
    expect(vi.mocked(recordsApi.saveRecordsMapping).mock.calls[0]![1]).toEqual({
      version: 3,
      mappings: [
        { categoryId: "elite-men", recordCategory: "45–49" },
        { categoryId: "elite-women", recordCategory: "Open Masters" },
      ],
    });
  });

  it("describes Save mapping by a failed save (#435)", async () => {
    vi.mocked(recordsApi.saveRecordsMapping).mockRejectedValue(new Error("down"));
    render(<RecordsMappingPage meetingId={meetingId} />);
    const save = await screen.findByRole("button", { name: "Save mapping" });
    expect(save).not.toHaveAttribute("aria-describedby");
    await userEvent.setup().click(save);
    await waitFor(() => expect(save).toHaveAccessibleDescription("Save failed"));
    const error = screen.getByTestId("records-mapping-error");
    expectInlineError(error, save, screen.getByRole("table"));
    expect(error.nextElementSibling).toContainElement(save);
  });

  it("disables mixed-gender rows and shows a dash when records cannot be loaded", async () => {
    vi.mocked(recordsApi.fetchRecords).mockRejectedValue(new Error("down"));
    const base = await recordsApi.fetchRecordsMapping("x");
    vi.mocked(recordsApi.fetchRecordsMapping).mockResolvedValue({
      ...base,
      mappings: [
        ...base.mappings,
        {
          categoryId: "mixed-open",
          categoryName: "Mixed Open",
          gender: "X",
          defaultRecordCategory: null,
          recordCategory: null,
        },
      ],
    } as never);
    render(<RecordsMappingPage meetingId={meetingId} />);
    const mixed = await screen.findByLabelText("Record category for Mixed Open (Mixed)");
    expect(mixed).toBeDisabled();
    expect(screen.getByText("No record mapping")).toBeInTheDocument();
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByText("—", { selector: "td" })).toBeInTheDocument();
  });

  it("recordTimesFor ignores the other gender and picks the fastest per scope", () => {
    const list = [rec("M", "Elite", 110000), rec("M", "Elite", 105000), rec("W", "Elite", 90000)];
    expect(recordTimesFor(list as never, "M", "Elite")).toBe("National 1:45");
    expect(recordTimesFor(list as never, "W", "Open Masters")).toBe("");
  });
});

describe("RecordsMappingPage unavailable bands", () => {
  it("flags only rows whose band was not imported for that gender", async () => {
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
    vi.mocked(recordsApi.fetchRecords).mockResolvedValue({
      allLocked: false,
      records: [],
    } as never);
    vi.mocked(api.fetchMeeting).mockResolvedValue({ name: "Test meeting" } as never);
    vi.mocked(recordsApi.fetchRecordsMapping).mockResolvedValue({
      allLocked: false,
      version: 1,
      availableRecordCategories: { M: ["Elite"], W: ["Elite"] },
      mappings: [
        {
          categoryId: "cat-missing",
          categoryName: "Men 45-49",
          gender: "M",
          defaultRecordCategory: "45-49",
          recordCategory: "45-49",
        },
        {
          categoryId: "cat-ok",
          categoryName: "Men Elite",
          gender: "M",
          defaultRecordCategory: "Elite",
          recordCategory: "Elite",
        },
      ],
    });

    render(<RecordsMappingPage meetingId={meetingId} />);

    const unavailableSelect = await screen.findByRole("combobox", {
      name: "Record category for Men 45-49 (Men)",
    });
    expect(
      within(unavailableSelect).getByRole("option", { name: "45-49 (not in imported records)" }),
    ).toBeInTheDocument();
    expect(unavailableSelect).toHaveValue("45-49");
    expect(unavailableSelect).toHaveAccessibleDescription(
      /“45-49” was not imported for this gender/,
    );
    const noteId = unavailableSelect.getAttribute("aria-describedby");
    expect(noteId).toBeTruthy();
    expect(document.getElementById(noteId!)).toHaveTextContent("was not imported for this gender");

    const availableSelect = screen.getByRole("combobox", {
      name: "Record category for Men Elite (Men)",
    });
    expect(availableSelect).not.toHaveAttribute("aria-describedby");
    expect(
      within(availableSelect).queryByRole("option", { name: /not in imported records/ }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(/was not imported for this gender/)).toHaveLength(1);
  });
});
