import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { FinishRow } from "../../lib/finishOrderDraft";
import { OrderEditor } from "./OrderEditor";

function Harness({ ids }: { ids: string[] }) {
  const [rows, setRows] = useState<FinishRow[]>(
    ids.map((entryId) => ({ entryId, tiedWithPrevious: false })),
  );
  return (
    <OrderEditor
      rows={rows}
      onChange={setRows}
      candidates={[]}
      label={(id) => `#${id}`}
      allowDraws
      disabled={false}
    />
  );
}

const order = () =>
  screen.getAllByRole("listitem").map((item) => item.textContent?.match(/#\d+/)?.[0]);
const box = (id: string) => screen.getByRole("spinbutton", { name: `Place for #${id}` });

describe("OrderEditor place box (#487)", () => {
  it("moves a rider straight to a typed place by keyboard", async () => {
    const user = userEvent.setup();
    render(<Harness ids={["21", "22", "23", "24", "25"]} />);
    await user.clear(box("25"));
    await user.type(box("25"), "2{Enter}");
    expect(order()).toEqual(["#21", "#25", "#22", "#23", "#24"]);
    expect(box("25")).toHaveValue(2);
    expect(box("25")).toHaveFocus();
    expect(box("22")).toHaveValue(3);
  });

  it("moves on leaving the box, and puts back a place that changes nothing", async () => {
    const user = userEvent.setup();
    render(<Harness ids={["21", "22", "23"]} />);
    await user.clear(box("21"));
    await user.type(box("21"), "99");
    await user.tab();
    expect(order()).toEqual(["#22", "#23", "#21"]);
    await user.clear(box("21"));
    await user.tab();
    expect(order()).toEqual(["#22", "#23", "#21"]);
    expect(box("21")).toHaveValue(3);
  });
});
