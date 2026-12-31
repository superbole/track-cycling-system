import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

beforeEach(() => {
  localStorage.clear();
});

describe("EntryRiderForm drafts", () => {
  const base = {
    categories: [...CANONICAL_CATEGORIES],
    races: [],
    roles: ["race_secretary" as const],
    showCsaIdField: false,
    pending: false,
    formError: null,
    onSubmit: () => undefined,
    onCancel: () => undefined,
  };

  it("shows Not saved and stores a draft once the form is edited", () => {
    render(<EntryRiderForm {...base} mode="edit" initial={lockedEntry} draftKey="tcs:draft:t1" />);
    expect(screen.queryByTestId("entry-draft-marker")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "Draft" } });
    expect(screen.getByTestId("entry-draft-marker")).toHaveTextContent("Not saved");
    expect(localStorage.getItem("tcs:draft:t1")).toContain("Draft");
  });

  it("offers server copy beside a draft that started from an older version", () => {
    localStorage.setItem(
      "tcs:draft:t2",
      JSON.stringify({
        values: { provinceOrClub: "Mine" },
        baseVersion: 1,
        savedAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    render(<EntryRiderForm {...base} mode="edit" initial={lockedEntry} draftKey="tcs:draft:t2" />);
    expect(screen.getByLabelText(/Province or club/i)).toHaveValue("Mine");
    expect(screen.getByTestId("entry-draft-stale")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("entry-draft-use-server"));
    expect(screen.getByLabelText(/Province or club/i)).toHaveValue("Sample Club");
    expect(localStorage.getItem("tcs:draft:t2")).toBeNull();
  });

  it("deletes the draft on discard", () => {
    render(<EntryRiderForm {...base} mode="edit" initial={lockedEntry} draftKey="tcs:draft:t3" />);
    fireEvent.change(screen.getByLabelText(/Province or club/i), { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(localStorage.getItem("tcs:draft:t3")).toBeNull();
  });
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
    expect(screen.getByLabelText("Scratch Race")).toBeInTheDocument();
    expect(screen.getByLabelText("1500")).toBeInTheDocument();
  });

  it("offers only disciplines with a race for the category and avoids default Points", () => {
    render(
      <EntryRiderForm mode="create" races={[openRace("scratch", ["elite-men"])]} {...baseProps} />,
    );
    expect(screen.queryByLabelText("Points Race")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Scratch Race")).toBeChecked();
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
    expect(screen.getByLabelText("1500")).toBeChecked();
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
    expect(screen.getByLabelText("Scratch Race")).not.toBeChecked();
  });

  it("shows general server errors beside the submit button, not on a field", () => {
    render(
      <EntryRiderForm
        mode="create"
        categories={[...CANONICAL_CATEGORIES]}
        races={[]}
        roles={["race_secretary"]}
        showCsaIdField={false}
        pending={false}
        formError="Save failed"
        onSubmit={vi.fn()}
        onCancel={() => undefined}
      />,
    );
    const error = screen.getByTestId("entry-form-error");
    const submit = screen.getByRole("button", { name: "Add entry" });
    expect(screen.getByLabelText("Race number")).not.toHaveAttribute("aria-invalid");
    expect(error.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps aria-invalid off the Events fieldset but describes and focuses it", () => {
    const onSubmit = vi.fn();
    // The UI cannot untick the last event, so an entry with no events is the way to reach the error.
    const noEvents = { ...lockedEntry, events: [] };
    render(
      <EntryRiderForm
        mode="edit"
        categories={[...CANONICAL_CATEGORIES]}
        races={[]}
        roles={["race_secretary"]}
        initial={noEvents}
        showCsaIdField={false}
        pending={false}
        formError={null}
        onSubmit={onSubmit}
        onCancel={() => undefined}
      />,
    );
    fireEvent.submit(screen.getByTestId("entry-rider-form"));

    const group = screen.getByRole("group", { name: "Events" });
    const error = screen.getByTestId("entry-form-error");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(group).not.toHaveAttribute("aria-invalid");
    expect(group).toHaveAttribute("aria-describedby", error.id);
    expect(group).toHaveFocus();
  });

  describe("race number check (#289)", () => {
    const other = EntryOfficialResponseSchema.parse({
      ...lockedEntry,
      id: "00000000-0000-4000-8000-000000000012",
      riderId: "00000000-0000-4000-8000-000000000013",
      raceNumber: "1",
      firstName: "Sam",
      lastName: "Example",
    });
    const openRaces = [{ ...races[0]!, status: "scheduled" as const }];
    const renderForm = (props: Partial<React.ComponentProps<typeof EntryRiderForm>> = {}) =>
      render(
        <EntryRiderForm
          mode="create"
          categories={[...CANONICAL_CATEGORIES]}
          races={openRaces}
          roles={["race_secretary"]}
          showCsaIdField={false}
          pending={false}
          formError={null}
          entries={[other, lockedEntry]}
          onSubmit={() => undefined}
          onCancel={() => undefined}
          {...props}
        />,
      );

    it("names the rider holding a used number, disables save, and allows 12 when 1 is used", () => {
      renderForm();
      const input = screen.getByLabelText(/Race number/i);
      fireEvent.change(input, { target: { value: "1" } });
      expect(screen.getByTestId("entry-race-number-error")).toHaveTextContent(/Sam Example/);
      expect(screen.getByRole("button", { name: "Add entry" })).toBeDisabled();
      fireEvent.change(input, { target: { value: "01" } });
      expect(screen.getByTestId("entry-race-number-error")).toBeInTheDocument();
      fireEvent.change(input, { target: { value: "12" } });
      expect(screen.queryByTestId("entry-race-number-error")).toBeNull();
      expect(screen.getByRole("button", { name: "Add entry" })).toBeEnabled();
    });

    it("offers the next free number on create", () => {
      renderForm();
      fireEvent.click(screen.getByTestId("entry-race-number-suggestion"));
      expect(screen.getByLabelText(/Race number/i)).toHaveValue("2");
    });

    it("flags another rider's number on edit but keeps the rider's own number valid", () => {
      renderForm({ mode: "edit", initial: lockedEntry });
      const input = screen.getByLabelText(/Race number/i);
      expect(screen.queryByTestId("entry-race-number-error")).toBeNull();
      fireEvent.change(input, { target: { value: "1" } });
      expect(screen.getByTestId("entry-race-number-error")).toHaveTextContent(/Sam Example/);
      fireEvent.change(input, { target: { value: "7" } });
      expect(screen.queryByTestId("entry-race-number-error")).toBeNull();
    });

    it("shows a server conflict under the field while the number is unchanged", () => {
      const onSubmit = vi.fn();
      const { rerender } = renderForm({ entries: [], onSubmit });
      fireEvent.change(screen.getByLabelText(/Race number/i), { target: { value: "5" } });
      fireEvent.change(screen.getByLabelText(/First name/i), { target: { value: "Alex" } });
      fireEvent.change(screen.getByLabelText(/Last name/i), { target: { value: "Sample" } });
      fireEvent.change(screen.getByLabelText(/Gender/i), { target: { value: "M" } });
      fireEvent.submit(screen.getByTestId("entry-rider-form"));
      expect(onSubmit).toHaveBeenCalled();
      rerender(
        <EntryRiderForm
          mode="create"
          categories={[...CANONICAL_CATEGORIES]}
          races={openRaces}
          roles={["race_secretary"]}
          showCsaIdField={false}
          pending={false}
          formError={null}
          entries={[]}
          raceNumberServerError="Race number is already used in this meeting"
          onSubmit={onSubmit}
          onCancel={() => undefined}
        />,
      );
      expect(screen.getByTestId("entry-race-number-error")).toHaveTextContent(/already used/);
      expect(screen.getByLabelText(/First name/i)).toHaveValue("Alex");
      fireEvent.change(screen.getByLabelText(/Race number/i), { target: { value: "6" } });
      expect(screen.queryByTestId("entry-race-number-error")).toBeNull();
    });
  });
});

describe("EntryRiderForm offline write block (SPEC.md 6.4)", () => {
  it("shows 'Offline — not saved', disables saving and keeps the draft", async () => {
    const { LiveConnectionProvider } = await import("../live/LiveConnectionProvider");
    class FakeEventSource {
      onopen = null;
      onerror = null;
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal("EventSource", FakeEventSource);
    const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    const onSubmit = vi.fn();
    try {
      render(
        <LiveConnectionProvider meetingId="m1">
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
          />
        </LiveConnectionProvider>,
      );
      fireEvent.change(screen.getByLabelText(/First name/i), { target: { value: "Alex" } });
      expect(await screen.findByTestId("offline-not-saved")).toHaveTextContent(
        "Offline — not saved",
      );
      expect(screen.getByRole("button", { name: /Add entry/i })).toBeDisabled();
      fireEvent.submit(screen.getByTestId("entry-rider-form"));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByLabelText(/First name/i)).toHaveValue("Alex");
      expect(screen.getByTestId("connection-indicator")).toHaveAttribute("data-status", "offline");
    } finally {
      online.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
