import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RaceDayField } from "./RaceDayField";

const oneDay = { startDate: "2030-01-05", endDate: "2030-01-05" };

describe("RaceDayField", () => {
  it("is hidden in a one-day meeting when the day is fine", () => {
    for (const value of [null, 1]) {
      const { container } = render(
        <RaceDayField meeting={oneDay} value={value} onChange={() => undefined} />,
      );
      expect(container).toBeEmptyDOMElement();
    }
  });

  it("lets a race outside the meeting move back in, or clears its day (#578)", () => {
    const onChange = vi.fn();
    render(<RaceDayField meeting={oneDay} value={3} onChange={onChange} />);
    const select = screen.getByLabelText("Day");
    expect(select).toHaveDisplayValue("Day 3 (outside the meeting dates)");
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange.mock.calls).toEqual([[1], [null]]);
  });
});
