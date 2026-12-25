import { describe, expect, it } from "vitest";
import { preselectKids } from "../web/src/lib/preselect.ts";

const person = (id: number, name: string, birthDate: string) => ({ id, name, birthDate });
const suggest = (...args: Parameters<typeof preselectKids>) => Object.fromEntries(preselectKids(...args));

describe("kids suggested for a Baby Buddy import", () => {
  it("tells siblings with the same first name apart by birth date", () => {
    const children = [person(7, "Anna Maria Doe", "2024-03-02"), person(8, "Anna Sofie Doe", "2026-03-02")];
    expect(suggest(children, [person(1, "Anna", "2026-03-02")])).toEqual({ 8: 1 });
    expect(suggest(children, [person(1, "Anna", "2026-03-02"), person(2, "Anna", "2024-03-02")])).toEqual({
      7: 2,
      8: 1,
    });
  });

  it("tells twins apart by name", () => {
    const children = [person(7, "Mia Doe", "2026-03-02"), person(8, "Ben Doe", "2026-03-02")];
    expect(suggest(children, [person(1, "ben", "2026-03-02"), person(2, "Mia", "2026-03-02")])).toEqual({ 7: 2, 8: 1 });
    expect(suggest(children, [person(1, "Mia", "2026-03-02")])).toEqual({ 7: 1 });
  });

  it("finds a kid by birth date alone, or by name alone", () => {
    expect(suggest([person(7, "Benjamin Doe", "2026-03-02")], [person(1, "Ben", "2026-03-02")])).toEqual({ 7: 1 });
    expect(suggest([person(7, "Ben Doe", "2026-03-02")], [person(1, "Ben", "2026-03-20")])).toEqual({ 7: 1 });
  });

  it("suggests nobody when the match is unclear", () => {
    const twins = [person(7, "Anna Maria Doe", "2026-03-02"), person(8, "Anna Sofie Doe", "2026-03-02")];
    expect(suggest(twins, [person(1, "Anna", "2026-03-02")])).toEqual({});
    expect(suggest([person(7, "Mia Doe", "2026-03-02")], [person(1, "Ben", "2024-01-01")])).toEqual({});
  });
});
