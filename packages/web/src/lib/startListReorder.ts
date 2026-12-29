export type DropPlacement = "before" | "after" | "end";

export function insertIntoList(
  list: string[],
  movedId: string,
  anchorId: string | null,
  placement: DropPlacement,
): string[] {
  const next = list.filter((id) => id !== movedId);
  if (placement === "end" || anchorId === null) {
    next.push(movedId);
    return next;
  }
  const at = next.indexOf(anchorId);
  const insertAt = at < 0 ? next.length : placement === "after" ? at + 1 : at;
  next.splice(insertAt, 0, movedId);
  return next;
}
