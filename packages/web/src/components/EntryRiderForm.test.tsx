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

  it("offers only Men and Women gender options on create", () => {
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

    const genderOptions = Array.from(
      screen.getByLabelText(/Gender/i).querySelectorAll("option"),
      (option) => option.getAttribute("value"),
    );
    expect(genderOptions).toEqual(["", "M", "W"]);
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

  it("requires Men or Women when editing a legacy gender X rider (#246)", () => {
    const onSubmit = vi.fn();
    const xEntry = EntryOfficialResponseSchema.parse({
      ...lockedEntry,
      gender: "X",
    });
    const openRaces = [{ ...races[0]!, status: "scheduled" as const, startListClosedAt: null }];
    render(
      <EntryRiderForm
        mode="edit"
        categories={[...CANONICAL_CATEGORIES]}
        races={openRaces}
        roles={["race_secretary"]}
        initial={xEntry}
        showCsaIdField={false}
        pending={false}
        formError={null}
        onSubmit={onSubmit}
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByTestId("entry-gender-x-hint")).toBeInTheDocument();
    fireEvent.submit(screen.getByTestId("entry-rider-form"));
    expect(screen.getByTestId("entry-form-error")).toHaveTextContent(/Men or Women/i);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Gender/i), { target: { value: "M" } });
    fireEvent.submit(screen.getByTestId("entry-rider-form"));
    expect(onSubmit).toHaveBeenCalled();
  });

  const baseProps = {
    categories: [...CANONICAL_CATEGORIES],
    roles: ["race_secretary"] as const,
    showCsaIdField: false,
    pending: false,
    formError: null,
    onSubmit: () => undefined,
    onCancel: () => undefined,
  };
  const openRace = (discipline: "points" | "scratch" | "1500m", categories: string[]) => ({
    ...races[0]!,
    status: "scheduled" as const,
    discipline,
    categories,
  });

  it("explains the programme-first order when no programme exists", () => {
    render(<EntryRiderForm mode="create" races={[]} meetingId="m1" {...baseProps} />);
    expect(screen.getByTestId("entry-events-no-programme")).toBeInTheDocument();
    expect(screen.getByLabelText("Points Race")).toBeChecked();
    expect(screen.getByLabelText("Scratch")).toBeInTheDocument();
    expect(screen.getByLabelText("1500 m")).toBeInTheDocument();
  });

  it("offers only disciplines with a race for the category and avoids default Points", () => {
    render(
      <EntryRiderForm mode="create" races={[openRace("scratch", ["elite-men"])]} {...baseProps} />,
    );
    expect(screen.queryByLabelText("Points Race")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Scratch")).toBeChecked();
    expect(screen.queryByTestId("entry-events-no-programme")).not.toBeInTheDocument();
  });

  it("updates event choices when the category changes", () => {
    render(
      <EntryRiderForm
        mode="create"
        races={[openRace("points", ["elite-men"]), openRace("1500m", ["elite-women"])]}
        {...baseProps}
      />,
    );
    expect(screen.getByLabelText("Points Race")).toBeChecked();
    fireEvent.change(screen.getByLabelText(/Gender/i), { target: { value: "W" } });
    expect(screen.queryByLabelText("Points Race")).not.toBeInTheDocument();
    expect(screen.getByLabelText("1500 m")).toBeChecked();
  });

  it("keeps and marks a stored discipline with no matching race when editing", () => {
    render(
      <EntryRiderForm
        mode="edit"
        races={[openRace("scratch", ["elite-men"])]}
        initial={lockedEntry}
        {...baseProps}
      />,
    );
    expect(screen.getByLabelText(/Points Race/)).toBeChecked();
    expect(screen.getByTestId("entry-event-unmatched-points")).toBeInTheDocument();
    expect(screen.getByLabelText("Scratch")).not.toBeChecked();
  });
});
