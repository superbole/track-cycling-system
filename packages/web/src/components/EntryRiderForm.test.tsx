import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CANONICAL_CATEGORIES } from "@tcs/shared";
import { EntryRiderForm } from "./EntryRiderForm";

describe("EntryRiderForm", () => {
  it("rejects a 13-digit value in a text field", () => {
    const onSubmit = vi.fn();
    render(
      <EntryRiderForm
        mode="create"
        categories={[...CANONICAL_CATEGORIES]}
        canEditCategory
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
        canEditCategory={false}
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
});
