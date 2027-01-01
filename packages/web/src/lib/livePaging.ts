import type { LiveDisplayRow } from "@tcs/shared";
import { useEffect, useState } from "react";

/** Big-screen layout starts here (matches the 1200px CSS breakpoint in styles.css). */
export const BIG_SCREEN_QUERY = "(min-width: 1200px)";
/** Rows per page on the big screen; sized so header, banner and table fit at 1080p. */
export const BIG_SCREEN_PAGE_SIZE = 10;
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
