import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FieldHelp } from "./FieldHelp";

function setup() {
  render(
    <FieldHelp id="help-x" label="Distance">
      Race length.
    </FieldHelp>,
  );
  const button = screen.getByRole("button", { name: "Help: Distance" });
  return { button, wrapper: button.parentElement!, text: screen.getByText("Race length.") };
}

describe("FieldHelp", () => {
  it("opens while a mouse hovers and closes when it leaves", () => {
    const { wrapper, text } = setup();
    fireEvent.pointerEnter(wrapper, { pointerType: "mouse" });
    expect(text).toBeVisible();
    fireEvent.pointerLeave(wrapper, { pointerType: "mouse" });
    expect(text).not.toBeVisible();
  });

  it("closes again on a second tap", () => {
    const { button, wrapper, text } = setup();
    // A tap sends the enter event first, then the click.
    fireEvent.pointerEnter(wrapper, { pointerType: "touch" });
    fireEvent.click(button);
    expect(text).toBeVisible();
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerEnter(wrapper, { pointerType: "touch" });
    fireEvent.click(button);
    expect(text).not.toBeVisible();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });
});
