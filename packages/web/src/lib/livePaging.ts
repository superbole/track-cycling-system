import type { LiveDisplayRow } from "@tcs/shared";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Big-screen layout starts here (matches the 1200px CSS breakpoint in styles.css). */
export const BIG_SCREEN_QUERY = "(min-width: 1200px)";
/** Most rows per page on the big screen; fewer when a long title or a note takes the room. */
export const BIG_SCREEN_PAGE_SIZE = 10;
/** Fewest rows per page, however little room there is. */
export const BIG_SCREEN_MIN_PAGE_SIZE = 3;
/** From this many rows on a page, the next races share one line so they stay on a 1080p screen (#526). */
export const NEXT_RACES_LINE_FROM_ROWS = 7;
/** Room kept under the rows for the page number, in px (it takes 42 in styles.css). */
const PAGE_NUMBER_ROOM_PX = 44;
/** How long each page stays up before rotating. */
export const PAGE_ROTATE_MS = 8_000;

export type LiveTableInput = { key: string; caption: string; rows: LiveDisplayRow[] };
export type LivePage = { caption: string; rows: LiveDisplayRow[]; key: string };

/**
 * Split tables into pages of at most `pageSize` rows. A category table never shares a
 * page with another, so the caption always matches the rows beneath it.
 */
export function paginateTables(tables: readonly LiveTableInput[], pageSize: number): LivePage[] {
  const size = Math.max(1, Math.floor(pageSize));
  const pages: LivePage[] = [];
  for (const table of tables) {
    if (table.rows.length === 0) {
      continue;
    }
    for (let start = 0; start < table.rows.length; start += size) {
      pages.push({
        key: `${table.key}-${start}`,
        caption: table.caption,
        rows: table.rows.slice(start, start + size),
      });
    }
  }
  return pages;
}

/** True on the big-screen layout (TV or projector). Phones keep normal scrolling. */
export function useBigScreen(): boolean {
  const query = typeof window !== "undefined" && typeof window.matchMedia === "function";
  const [big, setBig] = useState(() =>
    query ? window.matchMedia(BIG_SCREEN_QUERY).matches : false,
  );
  useEffect(() => {
    if (!query) {
      return;
    }
    const mql = window.matchMedia(BIG_SCREEN_QUERY);
    const onChange = () => setBig(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return big;
}

/**
 * Index of the page to show. Rotates through `count` pages every `intervalMs` when
 * `active`; otherwise stays on page 0. Clamps when the page count shrinks.
 */
export function useRotatingPage(count: number, active: boolean, intervalMs: number): number {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!active || count <= 1) {
      return;
    }
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % count), intervalMs);
    return () => window.clearInterval(timer);
  }, [active, count, intervalMs]);
  return !active || index >= count ? 0 : index;
}

export type PageFit = {
  /** Height from the first row to the sponsor strip or the bottom of the screen. */
  available: number;
  /** Height of a row whose text does not wrap. */
  rowHeight: number;
  /** Extra height that wrapped rows take on the fullest page seen. */
  wrapped: number;
  /** Rows to show in all, or null when several tables always take turns. */
  totalRows: number | null;
};

/** Rows that fit on one page (#502). The page number only needs room when there is a second page. */
export function fitPageSize({ available, rowHeight, wrapped, totalRows }: PageFit): number {
  if (rowHeight <= 0) {
    return BIG_SCREEN_PAGE_SIZE;
  }
  const room = available - wrapped;
  if (totalRows !== null && totalRows <= BIG_SCREEN_PAGE_SIZE && totalRows * rowHeight <= room) {
    return BIG_SCREEN_PAGE_SIZE;
  }
  const fit = Math.floor((room - PAGE_NUMBER_ROOM_PX) / rowHeight);
  return Math.min(BIG_SCREEN_PAGE_SIZE, Math.max(BIG_SCREEN_MIN_PAGE_SIZE, fit));
}

/**
 * Page size for the big screen, measured so the last row and the page number stay above the
 * sponsor strip (#502). `content` is the loaded data: a new value starts the measuring again.
 */
export function useFittedPageSize(
  screen: RefObject<HTMLElement | null>,
  active: boolean,
  content: unknown,
  totalRows: number | null,
): number {
  const [size, setSize] = useState(BIG_SCREEN_PAGE_SIZE);
  const [resizes, setResizes] = useState(0);
  // What was measured so far. The plain row height holds until the window changes, so a last page
  // with one wrapped row is not taken for the normal height; wrapping starts again with new data.
  const seen = useRef<{ content: unknown; resizes: number; wrapped: number; rowHeight: number }>({
    content: null,
    resizes: 0,
    wrapped: 0,
    rowHeight: Infinity,
  });

  useEffect(() => {
    if (!active) {
      return;
    }
    const onResize = () => setResizes((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [active]);

  // No dependency list: the page on show changes what there is to measure. Setting the same size
  // again does nothing.
  useLayoutEffect(() => {
    const body = screen.current?.querySelector("tbody");
    if (!active || !body) {
      return;
    }
    if (seen.current.resizes !== resizes) {
      seen.current = { content, resizes, wrapped: 0, rowHeight: Infinity };
    } else if (seen.current.content !== content) {
      seen.current = { ...seen.current, content, wrapped: 0 };
    }
    const heights = [...body.rows].map((row) => row.getBoundingClientRect().height);
    const rowHeight = Math.min(seen.current.rowHeight, ...heights);
    seen.current.rowHeight = rowHeight;
    // Only ever grows for the same data, so the size settles instead of flipping between pages.
    const wrapped = heights.reduce((sum, height) => sum + height - rowHeight, 0);
    seen.current.wrapped = Math.max(seen.current.wrapped, wrapped);
    const strip = screen.current?.querySelector(".live__sponsors");
    const bottom = strip ? strip.getBoundingClientRect().top : window.innerHeight;
    setSize(
      fitPageSize({
        available: bottom - (body.getBoundingClientRect().top + window.scrollY),
        rowHeight,
        wrapped: seen.current.wrapped,
        totalRows,
      }),
    );
  });

  return size;
}
