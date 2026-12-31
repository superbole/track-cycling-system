import { RIDER_STATUS_CODES, type StartListEntryOfficial } from "@tcs/shared";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RiderStatusLegend } from "./RiderStatusLegend";
import { RiderStatusPanel } from "./RiderStatusPanel";

const row = {
  id: "11111111-1111-4111-8111-111111111111",
  entryId: "22222222-2222-4222-8222-222222222222",
  startPosition: 1,
  startSide: null,
  status: null,
  statusNote: null,
  relToPlace: null,
  version: 0,
  entry: { raceNumber: 7 },
} as unknown as StartListEntryOfficial;

describe("RiderStatusLegend", () => {
  it("explains all seven codes", () => {
    render(<RiderStatusLegend />);
    for (const code of RIDER_STATUS_CODES) {
      expect(screen.getByTestId(`status-legend-${code}`)).toBeTruthy();
    }
  });
});

describe("RiderStatusPanel", () => {
  it("requires a place for REL and sends note and place", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(
      <RiderStatusPanel rows={[row]} pending={false} canChange={() => true} onApply={onApply} />,
    );
    await user.selectOptions(screen.getByLabelText("Status for rider 7"), "REL");
    const apply = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    await user.type(screen.getByLabelText("Relegated to place for rider 7"), "4");
    await user.type(screen.getByLabelText("Status note for rider 7"), "Sprint obstruction");
    await user.click(apply);
    expect(onApply).toHaveBeenCalledWith(row, {
      status: "REL",
      statusNote: "Sprint obstruction",
      relToPlace: 4,
    });
  });

  it("clears a status and sends a null note", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const withStatus = {
      ...row,
      status: "DNF",
      statusNote: "Crash",
    } as unknown as StartListEntryOfficial;
    render(
      <RiderStatusPanel
        rows={[withStatus]}
        pending={false}
        canChange={() => true}
        onApply={onApply}
      />,
    );
    await user.selectOptions(screen.getByLabelText("Status for rider 7"), "");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith(withStatus, { status: null, statusNote: null });
  });

  it("does not offer clearing when the role cannot clear", () => {
    const withStatus = { ...row, status: "DNF" } as unknown as StartListEntryOfficial;
    render(
      <RiderStatusPanel
        rows={[withStatus]}
        pending={false}
        canChange={(_from, to) => to !== null}
        onApply={vi.fn()}
      />,
    );
    const empty = screen.getAllByRole("option").find((o) => (o as HTMLOptionElement).value === "");
    expect((empty as HTMLOptionElement).disabled).toBe(true);
  });

  it("hides riders whose status the role cannot change", () => {
    render(
      <RiderStatusPanel rows={[row]} pending={false} canChange={() => false} onApply={vi.fn()} />,
    );
    expect(screen.queryByTestId(`status-row-${row.entryId}`)).toBeNull();
  });
});
