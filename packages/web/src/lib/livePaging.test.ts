import type { LiveDisplayRow } from "@tcs/shared";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BIG_SCREEN_MIN_PAGE_SIZE,
  BIG_SCREEN_PAGE_SIZE,
  fitPageSize,
  paginateTables,
  useRotatingPage,
} from "./livePaging";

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

describe("fitPageSize (#502)", () => {
  const roomy = { available: 600, rowHeight: 50, wrapped: 0, totalRows: 25 };

  it("shows a full page when it fits with the page number", () => {
    expect(fitPageSize(roomy)).toBe(BIG_SCREEN_PAGE_SIZE);
  });

  it("drops rows when a wrapped title, a note or a wrapped row takes the room", () => {
    expect(fitPageSize({ ...roomy, available: 540 })).toBe(9);
    expect(fitPageSize({ ...roomy, available: 490 })).toBe(8);
    expect(fitPageSize({ ...roomy, wrapped: 50 })).toBe(10);
    expect(fitPageSize({ ...roomy, wrapped: 70 })).toBe(9);
  });

  it("keeps one page when every rider fits without a page number", () => {
    expect(fitPageSize({ ...roomy, available: 510, totalRows: 10 })).toBe(BIG_SCREEN_PAGE_SIZE);
    expect(fitPageSize({ ...roomy, available: 510, totalRows: null })).toBe(9);
  });

  it("never goes below the smallest page, and uses a full one before anything is measured", () => {
    expect(fitPageSize({ ...roomy, available: 80 })).toBe(BIG_SCREEN_MIN_PAGE_SIZE);
    expect(fitPageSize({ ...roomy, rowHeight: 0 })).toBe(BIG_SCREEN_PAGE_SIZE);
  });
});
