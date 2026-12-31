import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RecordsMappingPage } from "./RecordsMappingPage";

const meetingId = "00000000-0000-4000-8000-000000000001";

vi.mock("../../api", () => ({
  fetchAuthMe: vi.fn(),
  fetchMeeting: vi.fn(),
  isApiError: () => false,
}));
vi.mock("../../api/recordsApi", () => ({
  fetchRecordsMapping: vi.fn(),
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
      name: "Record category for Men 45-49",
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
      name: "Record category for Men Elite",
    });
    expect(availableSelect).not.toHaveAttribute("aria-describedby");
    expect(
      within(availableSelect).queryByRole("option", { name: /not in imported records/ }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(/was not imported for this gender/)).toHaveLength(1);
  });
});
