import type { Entry, Kid, Metric } from "../../../shared/types.ts";
import { score, type ReferenceSetId, type Score } from "../growth/reference.ts";
import { ageDays, type AgeBasis } from "./age.ts";
import { metricValue } from "./format.ts";

export interface PlotPoint {
  key: string;
  kid: Kid;
  entry: Entry;
  basis: AgeBasis;
  /** Age in days on the chosen basis. */
  x: number;
  value: number;
  score: Score | null;
}

export function kidPoints(
  kid: Kid,
  entries: Entry[],
  metric: Metric,
  basis: AgeBasis,
  set: ReferenceSetId,
): PlotPoint[] {
  const points: PlotPoint[] = [];
  for (const entry of entries) {
    if (entry.kidId !== kid.id) continue;
    const value = metricValue(entry, metric);
    if (value === null) continue;
    const x = ageDays(kid, entry.date, basis);
    points.push({
      key: `${entry.id}-${basis}`,
      kid,
      entry,
      basis,
      x,
      value,
      score: score(set, metric, kid.sex, x, value),
    });
  }
  return points.sort((a, b) => a.x - b.x || a.entry.id - b.entry.id);
}

/** Linear interpolation of a series at x, only inside the measured span. */
export function interpolate(points: PlotPoint[], x: number, pick: (p: PlotPoint) => number | null): number | null {
  if (points.length === 0 || x < points[0].x || x > points[points.length - 1].x) return null;
  for (let i = 0; i < points.length; i++) {
    const b = points[i];
    if (b.x === x) return pick(b);
    if (b.x > x) {
      const a = points[i - 1];
      const ya = pick(a);
      const yb = pick(b);
      if (ya === null || yb === null) return null;
      return ya + ((yb - ya) * (x - a.x)) / (b.x - a.x);
    }
  }
  return null;
}

export function latest(entries: Entry[], kidId: number, metric: Metric): Entry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kidId === kidId && metricValue(e, metric) !== null) return e;
  }
  return null;
}

export type RangePreset = "fit" | "6m" | "1y" | "2y" | "5y";
export const RANGE_DAYS: Record<Exclude<RangePreset, "fit">, number> = {
  "6m": 183,
  "1y": 366,
  "2y": 731,
  "5y": 1826,
};

/** The age window to draw: always from birth/due date, earlier if there are preterm points. */
export function xDomain(points: PlotPoint[], range: RangePreset): [number, number] {
  const xs = points.map((p) => p.x);
  const min = xs.length ? Math.min(...xs) : 0;
  const max = xs.length ? Math.max(...xs) : 0;
  const lower = min < 0 ? Math.floor((min - 4) / 7) * 7 : 0;
  if (range !== "fit") return [lower, RANGE_DAYS[range]];
  if (!xs.length) return [lower, RANGE_DAYS["6m"]];
  const span = max - lower;
  return [lower, Math.max(56, max + Math.max(14, span * 0.12))];
}
