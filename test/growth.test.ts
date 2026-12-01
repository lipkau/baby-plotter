import { describe, expect, it } from "vitest";
import type { Kid } from "../shared/types.ts";
import { normalCdf, normalQuantile, percentileCurve, score, sourcesInRange } from "../web/src/growth/reference.ts";
import {
  ageDays,
  formatAge,
  formatAgeOn,
  formatGestationalAge,
  gestationalAgeDays,
  isPreterm,
} from "../web/src/lib/age.ts";

const zOf = (p: number) => normalQuantile(p / 100);
const at = (metric: "weight" | "length" | "head", sex: "male" | "female", age: number, p: number) =>
  percentileCurve("who", metric, sex, zOf(p), age, age + 1)[0].points[0][1];

describe("normal distribution helpers", () => {
  it("round-trips quantile and CDF", () => {
    for (const p of [0.001, 0.03, 0.15, 0.5, 0.85, 0.97, 0.999]) {
      expect(normalCdf(normalQuantile(p))).toBeCloseTo(p, 6);
    }
    expect(normalQuantile(0.97)).toBeCloseTo(1.8808, 3);
  });
});

describe("WHO 2006 standards match the published birth charts", () => {
  // WHO percentile tables, birth row, rounded to 0.1.
  it.each([
    ["weight", "male", 3, 2.5],
    ["weight", "male", 50, 3.3],
    ["weight", "male", 97, 4.3],
    ["weight", "female", 3, 2.4],
    ["weight", "female", 50, 3.2],
    ["weight", "female", 97, 4.2],
    ["length", "male", 3, 46.3],
    ["length", "male", 50, 49.9],
    ["length", "male", 97, 53.4],
    ["head", "male", 3, 32.1],
    ["head", "male", 50, 34.5],
    ["head", "male", 97, 36.9],
  ] as const)("%s %s P%s at birth ≈ %s", (metric, sex, p, expected) => {
    expect(at(metric, sex, 0, p)).toBeCloseTo(expected, 1);
  });

  it("puts the median at z = 0 and inverts curves exactly", () => {
    const m = at("weight", "female", 200, 50);
    expect(score("who", "weight", "female", 200, m)!.z).toBeCloseTo(0, 6);
    const p85 = at("length", "male", 400, 85);
    expect(score("who", "length", "male", 400, p85)!.percentile).toBeCloseTo(85, 4);
  });

  it("uses the restricted method beyond +3 SD (continuous at 3)", () => {
    const sd3 = at("weight", "male", 100, normalCdf(3) * 100);
    expect(score("who", "weight", "male", 100, sd3 * 1.0001)!.z).toBeCloseTo(3, 2);
    expect(score("who", "weight", "male", 100, sd3 * 1.2)!.z).toBeGreaterThan(3);
  });
});

describe("published values the data must reproduce", () => {
  it("compares preterm babies with their completed gestational week", () => {
    // Olsen 2010, boys, 30 completed weeks (30+0 to 30+6): median 1443 g, placed mid-week.
    expect(at("weight", "male", (30 - 40) * 7 + 3.5, 50) * 1000).toBeCloseTo(1443, 0);
  });

  it("keeps the WHO step from length to height at 24 months sharp", () => {
    // WHO expanded tables, boys, day 731 (first day of standing height): P50 87.130 cm.
    expect(at("length", "male", 731, 50)).toBeCloseTo(87.13, 2);
  });

  it("covers babies born in the first half of week 23", () => {
    expect(score("who", "weight", "female", 23 * 7 - 280, 0.55)?.source).toBe("olsen");
    expect(score("de", "weight", "female", 23 * 7 - 280, 0.55)?.source).toBe("kh");
  });
});

describe("reference sets", () => {
  it("uses Olsen before term and WHO after for the WHO set", () => {
    expect(score("who", "weight", "male", -49, 2.0)!.source).toBe("olsen");
    expect(score("who", "weight", "male", 0, 3.3)!.source).toBe("who2006");
    expect(score("who", "length", "male", 3000, 130)!.source).toBe("who2007");
    expect(score("who", "head", "male", -200, 30)).toBeNull();
  });

  it("uses Kromeyer-Hauschild and KiGGS for the German set", () => {
    expect(score("de", "weight", "female", -49, 2.0)!.source).toBe("kh");
    expect(score("de", "head", "female", 60, 38)!.source).toBe("who2006");
    expect(score("de", "head", "female", 400, 46)!.source).toBe("kiggs");
    expect(sourcesInRange("de", "head", "female", -60, 365)).toEqual(["olsen", "who2006", "kiggs"]);
  });

  it("splits curves where the source changes", () => {
    const segs = percentileCurve("who", "weight", "male", 0, -70, 200);
    expect(segs.map((s) => s.source)).toEqual(["olsen", "who2006"]);
    expect(segs[0].points.at(-1)![0]).toBe(0);
    expect(segs[1].points[0][0]).toBe(0);
  });
});

describe("age arithmetic", () => {
  const twin: Kid = {
    id: 1,
    name: "Twin",
    sex: "female",
    birthDate: "2026-03-01",
    dueDate: "2026-04-19",
    color: 0,
    owners: [],
    canEdit: true,
  };

  it("derives gestational age and corrected age from the due date", () => {
    expect(gestationalAgeDays(twin)).toBe(231);
    expect(formatGestationalAge(231)).toBe("33+0");
    expect(isPreterm(twin)).toBe(true);
    expect(ageDays(twin, "2026-05-01", "actual")).toBe(61);
    expect(ageDays(twin, "2026-05-01", "corrected")).toBe(12);
    expect(ageDays(twin, "2026-03-01", "corrected")).toBe(-49);
  });

  it("does not correct the age of term kids", () => {
    const term: Kid = { ...twin, birthDate: "2026-04-15" };
    expect(isPreterm(term)).toBe(false);
    expect(ageDays(term, "2026-05-01", "corrected")).toBe(16);
  });

  it("counts calendar months, so birthdays are whole months and years", () => {
    const born = { ...twin, birthDate: "2026-03-01", dueDate: null };
    expect(formatAgeOn(born, "2027-03-01", "actual")).toBe("12 mo");
    expect(formatAgeOn(born, "2028-03-01", "actual")).toBe("2 y");
    expect(formatAgeOn(born, "2026-07-01", "actual")).toBe("4 mo");
    expect(formatAgeOn(born, "2026-07-16", "actual")).toBe("4 mo 2 wk");
    expect(formatAgeOn(born, "2026-04-15", "actual")).toBe("6 wk 3 d");
    const endOfMonth = { ...born, birthDate: "2026-01-31" };
    expect(formatAgeOn(endOfMonth, "2026-05-30", "actual")).toBe("3 mo 4 wk");
    expect(formatAgeOn(twin, "2027-04-19", "corrected")).toBe("12 mo");
  });

  it("formats ages", () => {
    expect(formatAge(-49)).toBe("−7 wk");
    expect(formatAge(10)).toBe("10 days");
    expect(formatAge(40)).toBe("5 wk 5 d");
    expect(formatAge(200)).toBe("6 mo 2 wk");
    expect(formatAge(1000)).toBe("2 y 8 mo");
  });
});
