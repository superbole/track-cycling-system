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
    races: [],
    roles: ["race_secretary" as const],
    showCsaIdField: false,
    pending: false,
    onCancel: () => undefined,
  };

  function fillCreate() {
    fireEvent.change(screen.getByLabelText("Race number"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Sample" } });
    fireEvent.change(screen.getByLabelText(/Gender/i), { target: { value: "M" } });
  }

  it("flags a duplicate rider number under Race number without submitting", () => {
    const onSubmit = vi.fn();
    render(
      <EntryRiderForm
        {...baseProps}
        mode="create"
        formError={null}
        takenRaceNumbers={["12", "13"]}
        onSubmit={onSubmit}
      />,
    );
    fillCreate();
    fireEvent.submit(screen.getByTestId("entry-rider-form"));
    const error = screen.getByTestId("entry-form-error");
    const input = screen.getByLabelText("Race number");
    expect(error).toHaveTextContent(/already used/i);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", error.id);
    expect(input).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
    // Entered data is kept.
    expect(screen.getByLabelText("First name")).toHaveValue("Alex");
  });

  it("shows a server race_number_taken rejection under Race number", () => {
    render(
      <EntryRiderForm
        {...baseProps}
        mode="create"
        formError="Race number is already used in this meeting"
        formErrorCode="race_number_taken"
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Race number")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByTestId("entry-form-error")).toHaveTextContent(/already used/i);
  });

  it("hides a server race_number_taken error once the race number is edited", () => {
    render(
      <EntryRiderForm
        {...baseProps}
        mode="create"
        formError="Race number is already used in this meeting"
        formErrorCode="race_number_taken"
        onSubmit={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Race number"), { target: { value: "99" } });
    expect(screen.queryByTestId("entry-form-error")).toBeNull();
    expect(screen.getByLabelText("Race number")).not.toHaveAttribute("aria-invalid");
  });

  it("shows other server errors beside the submit button, not on a field", () => {
    render(
      <EntryRiderForm
        {...baseProps}
        mode="create"
        formError="Save failed"
        formErrorCode="server_error"
        onSubmit={vi.fn()}
      />,
    );
    const error = screen.getByTestId("entry-form-error");
    const submit = screen.getByRole("button", { name: "Add entry" });
    expect(screen.getByLabelText("Race number")).not.toHaveAttribute("aria-invalid");
    expect(error.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
