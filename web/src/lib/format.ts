import type { Entry, Kid, Metric } from "../../../shared/types.ts";

export const METRICS: Metric[] = ["weight", "length", "head"];

export const METRIC_INFO: Record<Metric, { label: string; short: string; unit: string; field: keyof Entry }> = {
  weight: { label: "Weight", short: "Weight", unit: "kg", field: "weightKg" },
  length: { label: "Length / height", short: "Length", unit: "cm", field: "lengthCm" },
  head: { label: "Head circumference", short: "Head", unit: "cm", field: "headCm" },
};

const weightFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const cmFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const zFmt = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

export const formatNumber = (metric: Metric, v: number) => (metric === "weight" ? weightFmt : cmFmt).format(v);
export const formatValue = (metric: Metric, v: number) => `${formatNumber(metric, v)} ${METRIC_INFO[metric].unit}`;
export const formatZ = (z: number) => zFmt.format(z).replace("-", "−");

export function metricValue(entry: Entry, metric: Metric): number | null {
  return entry[METRIC_INFO[metric].field] as number | null;
}

export const ownerNames = (kid: Kid) => kid.owners.map((o) => o.name).join(", ") || "Not assigned";

/** Weight inputs accept kg or grams: nobody weighs 250 kg, no baby weighs 250 g. */
export function isGrams(raw: string): boolean {
  const v = parseDecimal(raw);
  return v !== null && v >= 250;
}

export function parseWeightKg(raw: string): number | null {
  const v = parseDecimal(raw);
  if (v === null) return null;
  return isGrams(raw) ? v / 1000 : v;
}

/** Accepts both "3.45" and "3,45". */
export function parseDecimal(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
