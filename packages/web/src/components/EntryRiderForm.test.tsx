import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CANONICAL_CATEGORIES, EntryOfficialResponseSchema } from "@tcs/shared";
import { EntryRiderForm } from "./EntryRiderForm";

const races = [
  {
    id: "00000000-0000-4000-8000-000000000020",
    meetingId: "00000000-0000-4000-8000-000000000001",
    eventNo: 1,
    day: null,
    discipline: "points" as const,
    round: null,
    raceGroup: "Elite Men",
    categories: ["elite-men"],
    distanceValue: 10,
    distanceUnit: "km" as const,
    laps: 40,
    riddenDistanceM: 10000,
    sprintIntervalLaps: 10,
    startTime: null,
    status: "racing" as const,
    cancelReason: null,
    startListClosedAt: null,
    version: 1,
  },
];

const lockedEntry = EntryOfficialResponseSchema.parse({
  id: "00000000-0000-4000-8000-000000000010",
  meetingId: "00000000-0000-4000-8000-000000000001",
  riderId: "00000000-0000-4000-8000-000000000011",
  raceNumber: "7",
  categoryId: "elite-men",
  provinceOrClub: "Sample Club",
  events: ["points"],
  firstName: "Alex",
  lastName: "Sample",
  gender: "M",
  version: 2,
  riderVersion: 1,
  csaId: null,
});

describe("EntryRiderForm", () => {
  it("rejects a 13-digit value in a text field", () => {
    const onSubmit = vi.fn();
    render(
      <EntryRiderForm
        mode="create"
        categories={[...CANONICAL_CATEGORIES]}
        races={[]}
        roles={["race_secretary"]}
        showCsaIdField
        pending={false}
        formError={null}
        onSubmit={onSubmit}
        onCancel={() => undefined}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Race number/i), {
      target: { value: "1234567890123" }, // pii-allow: not-an-sa-id
    });
    fireEvent.change(screen.getByLabelText(/First name/i), { target: { value: "Alex" } });
    fireEvent.change(screen.getByLabelText(/Last name/i), { target: { value: "Sample" } });
    fireEvent.submit(screen.getByTestId("entry-rider-form"));

    expect(screen.getByTestId("entry-form-error")).toHaveTextContent(/national ID/i);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("disables category when canEditCategory is false", () => {
    render(
      <EntryRiderForm
        mode="create"
        categories={[...CANONICAL_CATEGORIES]}
        races={[]}
        roles={["judge"]}
        showCsaIdField={false}
        pending={false}
        formError={null}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />,
    );

    expect(screen.getByLabelText(/Category/i)).toBeDisabled();
    expect(screen.getByTestId("entry-category-locked")).toBeInTheDocument();
  });

  it("lists all categories when gender is Open/mixed", () => {
    render(
      <EntryRiderForm
        mode="create"
        categories={[...CANONICAL_CATEGORIES]}
        races={[]}
        roles={["race_secretary"]}
        showCsaIdField={false}
        pending={false}
        formError={null}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Gender/i), { target: { value: "X" } });
    expect(screen.getByTestId("entry-category-open-mixed-hint")).toBeInTheDocument();
    expect(screen.getByLabelText(/Category/i).querySelectorAll("option").length).toBe(
      CANONICAL_CATEGORIES.length,
    );
  });

  it("keeps category when gender changes while category is locked after racing", () => {
    render(
      <EntryRiderForm
        mode="edit"
        categories={[...CANONICAL_CATEGORIES]}
        races={races}
        roles={["race_secretary"]}
        initial={lockedEntry}
        showCsaIdField={false}
        pending={false}
        formError={null}
        onSubmit={() => undefined}
        onCancel={() => undefined}
      />,
    );

    expect(screen.getByLabelText(/Category/i)).toBeDisabled();
    expect(screen.getByLabelText(/Gender/i)).toBeDisabled();
    expect(screen.getByLabelText(/Category/i)).toHaveValue("elite-men");
  });
});
