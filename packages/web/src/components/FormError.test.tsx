import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FormError } from "./FormError";

describe("FormError", () => {
  it("renders nothing without a message", () => {
    const { container } = render(<FormError message={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders an alert with the message", () => {
    render(<FormError id="x" message="Bad thing" testId="fe" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Bad thing");
    expect(screen.getByTestId("fe")).toHaveAttribute("id", "x");
  });
});
