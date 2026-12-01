/** The ids to show. Nothing saved means all of them, including kids added later. */
export function readSelection(saved: string | null, kidIds: number[]): number[] {
  if (saved === null) return kidIds;
  const savedIds = saved.split(",").map(Number);
  const selected = kidIds.filter((id) => savedIds.includes(id));
  // An empty choice is deliberate, unless it is only empty because the chosen kids were deleted.
  return selected.length || saved === "" ? selected : kidIds;
}

/** What to save for these ids; see readSelection. */
export const writeSelection = (selected: number[], kidIds: number[]): string | null =>
  sameIds(selected, kidIds) ? null : selected.join(",");

/** Compares two lists of unique ids, ignoring their order. */
export const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));
