import { describe, expect, it } from "vitest";
import { readSelection, writeSelection } from "../web/src/lib/selection.ts";

const reload = (selected: number[], before: number[], after = before) =>
  readSelection(writeSelection(selected, before), after);

describe("overview selection", () => {
  it("shows every kid until some are chosen", () => {
    expect(readSelection(null, [1, 2])).toEqual([1, 2]);
  });

  it("remembers a choice, including none, and keeps new kids out of it", () => {
    expect(reload([2], [1, 2])).toEqual([2]);
    expect(reload([], [1, 2])).toEqual([]);
    expect(reload([2], [1, 2], [1, 2, 3])).toEqual([2]);
  });

  it("includes new kids when all were shown", () => {
    expect(reload([2, 1], [1, 2], [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("drops deleted kids and shows all when none of the chosen ones are left", () => {
    expect(reload([1, 2], [1, 2, 3], [2, 3])).toEqual([2]);
    expect(reload([1], [1, 2, 3], [2, 3])).toEqual([2, 3]);
  });
});
