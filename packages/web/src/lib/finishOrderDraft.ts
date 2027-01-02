import type { PutFinishOrderInput } from "@tcs/shared";

/** One rider in the draft finishing order. `tiedWithPrevious` marks a draw with the rider above. */
export type FinishRow = { entryId: string; tiedWithPrevious: boolean };

/** Competition ranking: 1, 2, 2, 4 (SPEC.md 8.6 example 4). */
export function positionsOf(rows: readonly FinishRow[]): number[] {
  const positions: number[] = [];
  rows.forEach((row, index) => {
    const prev = positions[index - 1];
    positions.push(row.tiedWithPrevious && index > 0 && prev !== undefined ? prev : index + 1);
  });
  return positions;
}

/** Rebuild draft rows from the server's positions (shared position means a draw). */
export function rowsFromServer(
  entries: readonly { entryId: string; position: number }[],
): FinishRow[] {
  const sorted = [...entries].sort((a, b) => a.position - b.position);
  return sorted.map((row, index) => ({
    entryId: row.entryId,
    tiedWithPrevious: index > 0 && sorted[index - 1]!.position === row.position,
  }));
}

export function addRider(rows: readonly FinishRow[], entryId: string): FinishRow[] {
  if (rows.some((row) => row.entryId === entryId)) {
    return [...rows];
  }
  return [...rows, { entryId, tiedWithPrevious: false }];
}

export function removeRider(rows: readonly FinishRow[], entryId: string): FinishRow[] {
  const next = rows.filter((row) => row.entryId !== entryId);
  // The new first row cannot be tied with a rider above it.
  const first = next[0];
  if (first?.tiedWithPrevious) {
    next[0] = { ...first, tiedWithPrevious: false };
  }
  return next;
}

export function moveRider(rows: readonly FinishRow[], entryId: string, delta: -1 | 1): FinishRow[] {
  const from = rows.findIndex((row) => row.entryId === entryId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= rows.length) {
    return [...rows];
  }
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  // A move breaks the draws around it; the official marks them again on purpose.
  const low = Math.min(from, to);
  const high = Math.max(from, to) + 1;
  return next.map((row, index) =>
    index >= low && index <= high ? { ...row, tiedWithPrevious: false } : row,
  );
}

/**
 * Move a rider to row `place` (1 is the first row, clamped to the list). The rider's own draw is
 * cleared and a draw the rider lands in the middle of is split; other draws stay as they are.
 */
export function moveRiderToPlace(
  rows: readonly FinishRow[],
  entryId: string,
  place: number,
): FinishRow[] {
  if (!Number.isInteger(place) || !rows.some((row) => row.entryId === entryId)) {
    return [...rows];
  }
  const next = rows.map((row, index) => {
    // The rider below the one who leaves now heads what is left of the draw.
    const above = rows[index - 1];
    return above?.entryId === entryId && !above.tiedWithPrevious
      ? { ...row, tiedWithPrevious: false }
      : row;
  });
  const others = next.filter((row) => row.entryId !== entryId);
  const to = Math.max(0, Math.min(others.length, place - 1));
  const below = others[to];
  if (below) {
    others[to] = { ...below, tiedWithPrevious: false };
  }
  others.splice(to, 0, { entryId, tiedWithPrevious: false });
  return others;
}

export function toggleDraw(rows: readonly FinishRow[], entryId: string): FinishRow[] {
  return rows.map((row, index) =>
    row.entryId === entryId && index > 0
      ? { ...row, tiedWithPrevious: !row.tiedWithPrevious }
      : row,
  );
}

export function toPutEntries(rows: readonly FinishRow[]): PutFinishOrderInput["entries"] {
  const positions = positionsOf(rows);
  return rows.map((row, index) => ({ entryId: row.entryId, position: positions[index]! }));
}

export function rowsEqual(a: readonly FinishRow[], b: readonly FinishRow[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (row, i) => row.entryId === b[i]!.entryId && row.tiedWithPrevious === b[i]!.tiedWithPrevious,
    )
  );
}

/**
 * Parse a stopwatch time into integer milliseconds. Accepts `m:ss.fff`, `m:ss`
 * or plain seconds (`58.4`). Returns null when the text is not a valid time.
 */
export function parseWinnerTime(text: string): number | null {
  const match = text.trim().match(/^(?:(\d{1,3}):)?(\d{1,3})(?:[.,](\d{1,3}))?$/);
  if (!match) {
    return null;
  }
  const minutes = match[1] ? Number(match[1]) : 0;
  const seconds = Number(match[2]);
  if (match[1] && seconds >= 60) {
    return null;
  }
  const millis = match[3] ? Number(match[3].padEnd(3, "0")) : 0;
  const total = (minutes * 60 + seconds) * 1000 + millis;
  return total > 0 ? total : null;
}

/** Always `m:ss.fff` so the entry field shows what was stored. */
export function formatWinnerTimeInput(timeMs: number): string {
  const minutes = Math.floor(timeMs / 60000);
  const seconds = Math.floor((timeMs % 60000) / 1000);
  const millis = timeMs % 1000;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}
