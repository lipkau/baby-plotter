import type { BabyBuddyChild, Kid } from "../../../shared/types.ts";

type Child = Pick<BabyBuddyChild, "id" | "name" | "birthDate">;
type KnownKid = Pick<Kid, "id" | "name" | "birthDate">;

const sameBirthDate = (c: Child, k: KnownKid) => c.birthDate === k.birthDate;

/** Baby Buddy names include the last name, so a kid's name only has to match the first words. */
const sameName = (c: Child, k: KnownKid) => `${c.name} `.toLowerCase().startsWith(`${k.name.trim()} `.toLowerCase());

/**
 * Suggests the kid each Baby Buddy child belongs to, as child id to kid id.
 * No kid is suggested twice, and a child without a clear match is left out: a wrong suggestion
 * would mix the measurements of two children.
 */
export function preselectKids(children: Child[], kids: KnownKid[]): Map<number, number> {
  const matches = new Map<number, number>();
  const rules = [(c: Child, k: KnownKid) => sameBirthDate(c, k) && sameName(c, k), sameBirthDate, sameName];
  for (const rule of rules) {
    const openChildren = children.filter((c) => !matches.has(c.id));
    const taken = new Set(matches.values());
    const openKids = kids.filter((k) => !taken.has(k.id));
    for (const child of openChildren) {
      const candidates = openKids.filter((k) => rule(child, k));
      if (candidates.length !== 1) continue;
      const [kid] = candidates;
      if (openChildren.filter((c) => rule(c, kid)).length === 1) matches.set(child.id, kid.id);
    }
  }
  return matches;
}
