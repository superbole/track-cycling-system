import type { LiveDisplayRow } from "@tcs/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { paginateTables, useRotatingPage } from "./livePaging";

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ raceNumber: String(i) }) as unknown as LiveDisplayRow);

afterEach(() => {
  vi.useRealTimers();
});

describe("paginateTables", () => {
  it("splits a long table and keeps every rider", () => {
    const pages = paginateTables([{ key: "a", caption: "Order", rows: rows(25) }], 10);
    expect(pages.map((p) => p.rows.length)).toEqual([10, 10, 5]);
  });

  it("never mixes category tables on one page and skips empty ones", () => {
    const pages = paginateTables(
      [
        { key: "a", caption: "A", rows: rows(3) },
        { key: "b", caption: "B", rows: [] },
        { key: "c", caption: "C", rows: rows(2) },
      ],
      10,
    );
    expect(pages.map((p) => p.caption)).toEqual(["A", "C"]);
  });
});

describe("useRotatingPage", () => {
  it("rotates when active and stays on page 0 when not", () => {
    vi.useFakeTimers();
    const on = renderHook(() => useRotatingPage(3, true, 1000));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(on.result.current).toBe(1);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(on.result.current).toBe(0);
    const off = renderHook(() => useRotatingPage(3, false, 1000));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(off.result.current).toBe(0);
  });
});
