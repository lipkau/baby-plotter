import type { Metric, Sex } from "../../../shared/types.ts";
import rawData from "./reference-data.json";

interface Table {
  age: number[];
  l: number[];
  m: number[];
  s: number[];
}

type TableId = keyof typeof rawData;
const DATA = rawData as Record<TableId, Record<Sex, Table>>;

export type SourceId = "who2006" | "who2007" | "olsen" | "kh" | "kiggs";

export const SOURCES: Record<SourceId, { label: string; citation: string; restricted: boolean }> = {
  who2006: {
    label: "WHO 2006",
    citation: "WHO Child Growth Standards (2006), 0–5 years",
    restricted: true,
  },
  who2007: {
    label: "WHO 2007",
    citation: "WHO Growth Reference (2007), 5–19 years",
    restricted: true,
  },
  olsen: {
    label: "Olsen 2010",
    citation: "Olsen et al. (2010), intrauterine growth curves, 23–40 weeks",
    restricted: false,
  },
  kh: {
    label: "Kromeyer-Hauschild",
    citation: "Kromeyer-Hauschild et al. (2001); before term, Voigt et al. (1996, births from 1992)",
    restricted: false,
  },
  kiggs: {
    label: "KiGGS",
    citation: "KiGGS 2003–2006 reference percentiles, Robert Koch Institute",
    restricted: false,
  },
};

/** 23+0 weeks of gestation, where the preterm tables start (their first row sits at 23+3). */
const PRETERM_START = 23 * 7 - 280;

interface SegmentDef {
  table: TableId;
  /** Inclusive start, days relative to term birth. Defaults to the table start. */
  from?: number;
  /** Exclusive end. Defaults to the table end (inclusive). */
  to?: number;
}

export type ReferenceSetId = "who" | "de";

interface ReferenceSet {
  label: string;
  description: string;
  percentiles: number[];
  metrics: Record<Metric, SegmentDef[]>;
}

export const REFERENCE_SETS: Record<ReferenceSetId, ReferenceSet> = {
  who: {
    label: "WHO",
    description: "WHO standards from birth, Olsen intrauterine curves before the due date.",
    percentiles: [3, 15, 50, 85, 97],
    metrics: {
      weight: [
        { table: "olsen.weight", from: PRETERM_START, to: 0 },
        { table: "who2006.weight", from: 0, to: 1826 },
        { table: "who2007.weight", from: 1826 },
      ],
      length: [
        { table: "olsen.length", from: PRETERM_START, to: 0 },
        { table: "who2006.length", from: 0, to: 1826 },
        { table: "who2007.length", from: 1826 },
      ],
      head: [
        { table: "olsen.head", from: PRETERM_START, to: 0 },
        { table: "who2006.head", from: 0 },
      ],
    },
  },
  de: {
    label: "Germany",
    description: "Kromeyer-Hauschild for weight and length, KiGGS for head circumference from 4 months.",
    percentiles: [3, 10, 50, 90, 97],
    metrics: {
      weight: [{ table: "kh.weight", from: PRETERM_START }],
      length: [{ table: "kh.length", from: PRETERM_START }],
      head: [
        { table: "olsen.head", from: PRETERM_START, to: 0 },
        { table: "who2006.head", from: 0, to: 122 },
        { table: "kiggs.head", from: 122 },
      ],
    },
  },
};

interface Segment {
  source: SourceId;
  table: Table;
  from: number;
  to: number;
  last: boolean;
}

function segments(set: ReferenceSetId, metric: Metric, sex: Sex): Segment[] {
  const defs = REFERENCE_SETS[set].metrics[metric];
  return defs.map((d, i) => {
    const table = DATA[d.table][sex];
    return {
      source: d.table.split(".")[0] as SourceId,
      table,
      from: d.from ?? table.age[0],
      to: d.to ?? table.age[table.age.length - 1],
      last: i === defs.length - 1 || d.to === undefined,
    };
  });
}

function findSegment(segs: Segment[], age: number): Segment | undefined {
  return segs.find((s) => age >= s.from && (age < s.to || (s.last && age === s.to)));
}

interface Lms {
  l: number;
  m: number;
  s: number;
}

/** Linear interpolation of L, M and S between table rows, clamped to the table ends. */
export function lmsAt(t: Table, age: number): Lms {
  const n = t.age.length;
  if (age <= t.age[0]) return { l: t.l[0], m: t.m[0], s: t.s[0] };
  if (age >= t.age[n - 1]) return { l: t.l[n - 1], m: t.m[n - 1], s: t.s[n - 1] };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t.age[mid] <= age) lo = mid;
    else hi = mid;
  }
  const f = (age - t.age[lo]) / (t.age[hi] - t.age[lo]);
  const mix = (a: number[]) => a[lo] + (a[hi] - a[lo]) * f;
  return { l: mix(t.l), m: mix(t.m), s: mix(t.s) };
}

export function valueAtZ({ l, m, s }: Lms, z: number): number {
  if (Math.abs(l) < 1e-9) return m * Math.exp(s * z);
  return m * (1 + l * s * z) ** (1 / l);
}

function rawZ({ l, m, s }: Lms, y: number): number {
  if (Math.abs(l) < 1e-9) return Math.log(y / m) / s;
  return ((y / m) ** l - 1) / (l * s);
}

/**
 * z-score from LMS. WHO indicators use the "restricted" LMS method beyond ±3 SD,
 * which extrapolates linearly from the 2–3 SD distance instead of following the
 * skewed tail.
 */
export function zFromLms(lms: Lms, y: number, restricted: boolean): number {
  const z = rawZ(lms, y);
  if (!restricted || Math.abs(z) <= 3) return z;
  if (z > 3) {
    const sd3 = valueAtZ(lms, 3);
    const sd2 = valueAtZ(lms, 2);
    return 3 + (y - sd3) / (sd3 - sd2);
  }
  const sd3 = valueAtZ(lms, -3);
  const sd2 = valueAtZ(lms, -2);
  return -3 + (y - sd3) / (sd2 - sd3);
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26 erf, error < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Inverse standard normal CDF (Acklam's rational approximation). */
export function normalQuantile(p: number): number {
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239,
  ];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > 1 - pLow) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

export interface Score {
  z: number;
  percentile: number;
  source: SourceId;
}

export function score(set: ReferenceSetId, metric: Metric, sex: Sex, ageDays: number, value: number): Score | null {
  const seg = findSegment(segments(set, metric, sex), ageDays);
  if (!seg || !(value > 0)) return null;
  const z = zFromLms(lmsAt(seg.table, ageDays), value, SOURCES[seg.source].restricted);
  return { z, percentile: normalCdf(z) * 100, source: seg.source };
}

export interface CurveSegment {
  source: SourceId;
  /** [ageDays, value] pairs */
  points: Array<[number, number]>;
}

/** Sample a percentile curve over [from, to], split wherever the source changes. */
export function percentileCurve(
  set: ReferenceSetId,
  metric: Metric,
  sex: Sex,
  z: number,
  from: number,
  to: number,
  samples = 160,
): CurveSegment[] {
  const out: CurveSegment[] = [];
  if (!(to > from)) return out;
  const step = (to - from) / samples;
  for (const seg of segments(set, metric, sex)) {
    const lo = Math.max(from, seg.from);
    const hi = Math.min(to, seg.to);
    if (hi <= lo) continue;
    const points: Array<[number, number]> = [];
    const ages = new Set<number>([lo, hi]);
    // Include every table row in range so that sparse tables keep their shape.
    for (const a of seg.table.age) if (a > lo && a < hi) ages.add(a);
    for (let a = Math.ceil(lo / step) * step; a < hi; a += step) ages.add(a);
    for (const a of [...ages].sort((x, y) => x - y)) {
      points.push([a, valueAtZ(lmsAt(seg.table, a), z)]);
    }
    out.push({ source: seg.source, points });
  }
  return out;
}

/** Sources used by a set for a metric within an age window, for footnotes. */
export function sourcesInRange(set: ReferenceSetId, metric: Metric, sex: Sex, from: number, to: number): SourceId[] {
  const ids = segments(set, metric, sex)
    .filter((s) => Math.min(to, s.to) > Math.max(from, s.from))
    .map((s) => s.source);
  return [...new Set(ids)];
}

export function formatPercentile(p: number): string {
  if (p < 0.1) return "<P0.1";
  if (p > 99.9) return ">P99.9";
  if (p < 1 || p > 99) return `P${p.toFixed(1)}`;
  return `P${Math.round(p)}`;
}
