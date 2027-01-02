import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { expectInlineError } from "../../test/expectInlineError";
import { RecordsImportPage } from "./RecordsImportPage";

const meetingId = "00000000-0000-4000-8000-000000000001";

vi.mock("../../api", () => ({
  fetchAuthMe: vi.fn(async () => ({
    kind: "official",
    sessionId: "s",
    meetingId: "00000000-0000-4000-8000-000000000001",
    officialId: "o",
    tokenId: "t",
    name: "Official",
    roles: ["race_secretary"],
    tokenRoles: ["race_secretary"],
  })),
  fetchMeeting: vi.fn(async () => ({ name: "Test meeting", level: "national", province: null })),
  isApiError: () => false,
}));
vi.mock("../../api/recordsApi", () => ({
  fileToRecordsImportBody: vi.fn(async () => ({})),
  dryRunRecordsImport: vi.fn(),
  commitRecordsImport: vi.fn(),
  isRecordsApiError: () => false,
}));

import * as recordsApi from "../../api/recordsApi";

it("describes the file field and the import button by their error, and clears it (#435)", async () => {
  vi.mocked(recordsApi.dryRunRecordsImport)
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValueOnce({
      dryRun: true,
      valid: true,
      recordCount: 1,
      errors: [],
      lockedConflicts: [],
    } as never);
  vi.mocked(recordsApi.commitRecordsImport).mockRejectedValue(new Error("down"));
  render(<RecordsImportPage meetingId={meetingId} />);
  const input = await screen.findByLabelText("Records file (.xlsx or .csv)");
  expect(input).not.toHaveAttribute("aria-describedby");
  const pick = () =>
    fireEvent.change(input, { target: { files: [new File(["x"], "synthetic.csv")] } });

  pick();
  await waitFor(() => expect(input).toHaveAccessibleDescription("Dry run failed"));
  expectInlineError(screen.getByTestId("records-import-error"), input);
  pick();
  const button = await screen.findByRole("button", { name: "Import records" });
  expect(input).not.toHaveAttribute("aria-describedby");
  expect(button).not.toHaveAttribute("aria-describedby");

  fireEvent.click(button);
  await waitFor(() => expect(button).toHaveAccessibleDescription("Import failed"));
  expectInlineError(screen.getByTestId("records-import-error"), button, input);
});
