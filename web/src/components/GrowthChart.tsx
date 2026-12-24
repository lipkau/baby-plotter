import { scaleLinear } from "d3-scale";
import { area, curveMonotoneX, line } from "d3-shape";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Metric, Sex } from "../../../shared/types.ts";
import { normalQuantile, percentileCurve, type ReferenceSetId } from "../growth/reference.ts";
import { DAYS_PER_MONTH, DAYS_PER_YEAR } from "../lib/age.ts";
import { METRIC_INFO } from "../lib/format.ts";
import type { PlotPoint } from "../lib/series.ts";

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  points: PlotPoint[];
  /** Drawn faded: the actual-age twin of a corrected-age series. */
  ghost?: boolean;
}

export interface ChartLink {
  key: string;
  color: string;
  from: PlotPoint;
  to: PlotPoint;
}

interface Props {
  metric: Metric;
  mode: "value" | "z";
  domain: [number, number];
  /** Percentile curves to draw in value mode. */
  reference: { set: ReferenceSetId; sex: Sex } | null;
  percentiles: number[];
  series: ChartSeries[];
  links?: ChartLink[];
  zeroLabel: string;
  renderTooltip: (p: PlotPoint) => ReactNode;
  ariaLabel: string;
  emptyText?: string;
  /** Label points that carry an event such as "U3". */
  showEvents?: boolean;
}

/** A point that has a value in the current mode (kg/cm or z-score). */
interface Placed {
  point: PlotPoint;
  y: number;
  color: string;
}

const M = { top: 22, right: 46, bottom: 30, left: 46 };

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Tick {
  x: number;
  label: string;
}

function xTicks(lo: number, hi: number, zeroLabel: string, maxTicks: number): Tick[] {
  const span = hi - lo;
  const out: Tick[] = [];
  const push = (x: number, label: string) => {
    if (x >= lo - 0.01 && x <= hi + 0.01) out.push({ x, label: x === 0 ? zeroLabel : label });
  };
  const weekStep = (n: number) => [1, 2, 4, 8].find((s) => n / s <= maxTicks) ?? 8;

  if (span <= 126) {
    const step = weekStep(span / 7);
    for (let w = Math.ceil(lo / 7 / step) * step; w * 7 <= hi; w += step)
      push(w * 7, `${w < 0 ? "−" : ""}${Math.abs(w)} wk`);
    return out;
  }
  if (lo < 0) {
    for (let w = -4; w * 7 >= lo; w -= 4) push(w * 7, `−${Math.abs(w)} wk`);
  }
  if (span <= 1100) {
    const months = hi / DAYS_PER_MONTH;
    const positiveSlots = Math.max(2, maxTicks - out.length);
    const step = [1, 2, 3, 6, 12].find((s) => months / s <= positiveSlots) ?? 12;
    for (let m = 0; m * DAYS_PER_MONTH <= hi; m += step) {
      push(m === 0 ? 0 : m * DAYS_PER_MONTH, m > 0 && m % 12 === 0 ? `${m / 12} y` : `${m} mo`);
    }
  } else {
    const years = hi / DAYS_PER_YEAR;
    const step = [1, 2, 5].find((s) => years / s <= maxTicks) ?? 5;
    for (let y = 0; y * DAYS_PER_YEAR <= hi; y += step) push(y === 0 ? 0 : y * DAYS_PER_YEAR, `${y} y`);
  }
  return out.sort((a, b) => a.x - b.x);
}

/** Drop tick labels closer than minGap pixels, always keeping the zero tick. */
function spreadTicks(ticks: Tick[], px: (v: number) => number, minGap: number): Tick[] {
  const zero = ticks.find((t) => t.x === 0);
  const kept: Tick[] = zero ? [zero] : [];
  for (const t of ticks) {
    if (t === zero) continue;
    if (kept.every((k) => Math.abs(px(k.x) - px(t.x)) >= minGap)) kept.push(t);
  }
  return kept.sort((a, b) => a.x - b.x);
}

export function GrowthChart(props: Props) {
  const { metric, mode, domain, reference, percentiles, series, links = [], zeroLabel } = props;
  const [ref, width] = useWidth();
  const [active, setActive] = useState<Placed | null>(null);
  const clipId = `clip${useId().replace(/[^\w-]/g, "")}`;
  const compact = width < 640;
  const height = compact ? 300 : 400;
  const right = compact ? 38 : M.right;

  const yOf = useCallback((p: PlotPoint) => (mode === "value" ? p.value : (p.score?.z ?? null)), [mode]);

  // Depend on the reference's fields: callers pass a fresh object on every render.
  const refSet = reference?.set;
  const refSex = reference?.sex;
  const [lo, hi] = domain;
  const curves = useMemo(() => {
    if (mode !== "value" || !refSet || !refSex) return [];
    return percentiles.map((p) => ({
      p,
      segments: percentileCurve(refSet, metric, refSex, normalQuantile(p / 100), lo, hi),
    }));
  }, [mode, refSet, refSex, percentiles, metric, lo, hi]);

  // Points that have a value in the current mode, with that value resolved once.
  const plotted = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        placed: s.points.flatMap((point): Placed[] => {
          const v = yOf(point);
          return v === null ? [] : [{ point, y: v, color: s.color }];
        }),
      })),
    [series, yOf],
  );
  const allPlaced = useMemo(
    () =>
      plotted
        .flatMap((s) => s.placed)
        .filter((d) => d.point.x >= domain[0] && d.point.x <= domain[1])
        .sort((a, b) => a.point.x - b.point.x),
    [plotted, domain],
  );

  const yDomain = useMemo((): [number, number] => {
    const ys = allPlaced.map((d) => d.y);
    if (mode === "z") {
      return [Math.min(-2.4, ...ys.map((y) => y - 0.3)), Math.max(2.4, ...ys.map((y) => y + 0.3))];
    }
    for (const c of [curves[0], curves[curves.length - 1]]) {
      for (const seg of c?.segments ?? []) for (const [, v] of seg.points) ys.push(v);
    }
    if (!ys.length) return [0, 1];
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const pad = (hi - lo || hi * 0.1 || 1) * 0.06;
    return [Math.max(0, lo - pad), hi + pad];
  }, [allPlaced, curves, mode]);

  const x = scaleLinear()
    .domain(domain)
    .range([M.left, Math.max(M.left + 1, width - right)]);
  const y = scaleLinear()
    .domain(yDomain)
    .range([height - M.bottom, M.top]);
  if (mode === "value") y.nice(6);

  const zTicks = percentiles.map((p) => ({ z: normalQuantile(p / 100), label: `P${p}` }));
  const yTicks =
    mode === "z"
      ? zTicks.map((t) => ({ v: t.z, label: t.label }))
      : y.ticks(compact ? 5 : 7).map((v) => ({ v, label: String(v) }));

  const ticks = width
    ? spreadTicks(
        xTicks(domain[0], domain[1], zeroLabel, Math.max(3, Math.floor((width - M.left - right) / 64))),
        x,
        54,
      )
    : [];

  const dataLine = line<Placed>()
    .x((d) => x(d.point.x))
    .y((d) => y(d.y))
    .curve(curveMonotoneX);
  const refLine = line<[number, number]>()
    .x((d) => x(d[0]))
    .y((d) => y(d[1]));

  const band = (lower: number, upper: number): Array<{ key: string; d: string }> => {
    if (mode === "z") {
      const z0 = normalQuantile(lower / 100);
      const z1 = normalQuantile(upper / 100);
      return [{ key: "z", d: `M${x(domain[0])},${y(z0)}H${x(domain[1])}V${y(z1)}H${x(domain[0])}Z` }];
    }
    const lo = curves.find((c) => c.p === lower);
    const hi = curves.find((c) => c.p === upper);
    if (!lo || !hi) return [];
    return lo.segments.map((seg, i) => {
      const top = hi.segments[i].points;
      const d = area<[number, number]>()
        .x((pt) => x(pt[0]))
        .y0((pt) => y(pt[1]))
        .y1((_, j) => y(top[j][1]))(seg.points);
      return { key: seg.source, d: d ?? "" };
    });
  };

  const outer = band(percentiles[0], percentiles[percentiles.length - 1]);
  const inner = band(percentiles[1], percentiles[percentiles.length - 2]);

  // Right-edge percentile labels, skipping any that would collide.
  const curveLabels: Array<{ p: number; y: number }> = [];
  for (const c of curves) {
    const last = c.segments[c.segments.length - 1]?.points.at(-1);
    if (!last) continue;
    const ly = y(last[1]);
    if (curveLabels.every((l) => Math.abs(l.y - ly) >= 11)) curveLabels.push({ p: c.p, y: ly });
  }

  // Event labels (e.g. U3) above their point, greedily dropping overlaps.
  const eventLabels: Array<{ key: string; x: number; y: number; text: string }> = [];
  for (const s of plotted) {
    if (s.ghost || props.showEvents === false) continue;
    for (const { point, y: v } of s.placed) {
      if (!point.entry.event || point.x < domain[0] || point.x > domain[1]) continue;
      const lx = x(point.x);
      const ly = y(v) - 11;
      if (eventLabels.every((l) => Math.abs(l.x - lx) > 30 || Math.abs(l.y - ly) > 12)) {
        eventLabels.push({ key: point.key, x: lx, y: ly, text: point.entry.event });
      }
    }
  }

  const pickNearest = (mx: number, my: number) => {
    let best: Placed | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const d of allPlaced) {
      const dist = Math.abs(x(d.point.x) - mx) + 0.35 * Math.abs(y(d.y) - my);
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    return bestD < 80 ? best : null;
  };

  // Pointing outside closes the details: a tap elsewhere does not reliably blur the chart on touch screens.
  const isActive = active !== null;
  useEffect(() => {
    if (!isActive) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [isActive, ref]);

  const showNearest = (e: MouseEvent<SVGRectElement>) => {
    const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (box) setActive(pickNearest(e.clientX - box.left, e.clientY - box.top));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!allPlaced.length) return;
    const i = active ? allPlaced.indexOf(active) : -1;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      setActive(allPlaced[Math.min(allPlaced.length - 1, i + 1)]);
      e.preventDefault();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      setActive(allPlaced[Math.max(0, i - 1)]);
      e.preventDefault();
    } else if (e.key === "Escape") setActive(null);
  };

  const ax = active ? x(active.point.x) : 0;
  const ay = active ? y(active.y) : 0;
  const plotBottom = height - M.bottom;

  return (
    <div className="chart" ref={ref}>
      <figure
        className="chart-focus"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the chart is keyboard-operable; arrow keys step through measurements.
        tabIndex={0}
        aria-label={`${props.ariaLabel}. Use the arrow keys to step through measurements.`}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {domain[0] < 0 && (
              <g className="chart-preterm">
                <rect x={x(domain[0])} y={M.top} width={x(0) - x(domain[0])} height={plotBottom - M.top} />
                {x(0) - x(domain[0]) > 90 && (
                  <text x={x(domain[0]) + 6} y={M.top + 12}>
                    Before due date
                  </text>
                )}
              </g>
            )}

            <g className="chart-grid">
              {yTicks.map((t) => (
                <line key={t.v} x1={M.left} x2={width - right} y1={y(t.v)} y2={y(t.v)} />
              ))}
            </g>

            {outer.map((b) => (
              <path key={b.key} className="band band-outer" d={b.d} />
            ))}
            {inner.map((b) => (
              <path key={b.key} className="band band-inner" d={b.d} />
            ))}
            {mode === "z" && <line className="ref-median" x1={M.left} x2={width - right} y1={y(0)} y2={y(0)} />}

            {curves.map((c) =>
              c.segments.map((seg) => (
                <path
                  key={`${c.p}-${seg.source}`}
                  className={c.p === 50 ? "ref-median" : "ref-line"}
                  d={refLine(seg.points) ?? ""}
                />
              )),
            )}
            <g className="chart-axis-text">
              {curveLabels.map((l) => (
                <text key={l.p} x={width - right + 6} y={l.y} dy="0.32em">
                  P{l.p}
                </text>
              ))}
            </g>

            {domain[0] < 0 && <line className="chart-zero" x1={x(0)} x2={x(0)} y1={M.top} y2={plotBottom} />}
            <line className="chart-baseline" x1={M.left} x2={width - right} y1={plotBottom} y2={plotBottom} />

            <g className="chart-axis-text">
              {yTicks.map((t) => (
                <text key={t.v} x={M.left - 8} y={y(t.v)} dy="0.32em" textAnchor="end">
                  {t.label}
                </text>
              ))}
              {mode === "value" && (
                <text x={M.left - 8} y={M.top - 10} textAnchor="end">
                  {METRIC_INFO[metric].unit}
                </text>
              )}
              {ticks.map((t, i) => (
                <text
                  key={t.x}
                  x={x(t.x)}
                  y={plotBottom + 18}
                  textAnchor={i === 0 && x(t.x) - M.left < 12 ? "start" : "middle"}
                >
                  {t.label}
                </text>
              ))}
            </g>

            <defs>
              <clipPath id={clipId}>
                <rect x={M.left - 6} y={0} width={width - right - M.left + 12} height={plotBottom + 6} />
              </clipPath>
            </defs>
            <g clipPath={`url(#${clipId})`}>
              {links.map((l) => {
                const fromY = yOf(l.from);
                const toY = yOf(l.to);
                if (fromY === null || toY === null) return null;
                return (
                  <line
                    key={l.key}
                    className="chart-link"
                    stroke={l.color}
                    x1={x(l.from.x)}
                    y1={y(fromY)}
                    x2={x(l.to.x)}
                    y2={y(toY)}
                  />
                );
              })}
              {plotted.map((s) => (
                <g key={s.id} className={s.ghost ? "series series-ghost" : "series"}>
                  {s.placed.length > 1 && <path d={dataLine(s.placed) ?? ""} stroke={s.color} />}
                  {s.placed.map((d) => (
                    <circle key={d.point.key} cx={x(d.point.x)} cy={y(d.y)} r={s.ghost ? 3 : 4} fill={s.color} />
                  ))}
                </g>
              ))}
              <g className="chart-event-text">
                {eventLabels.map((l) => (
                  <text key={l.key} x={l.x} y={l.y} textAnchor="middle">
                    {l.text}
                  </text>
                ))}
              </g>
            </g>

            {active && (
              <g className="chart-active">
                <line x1={ax} x2={ax} y1={M.top} y2={plotBottom} />
                <circle cx={ax} cy={ay} r={6} fill={active.color} />
              </g>
            )}

            {!allPlaced.length && props.emptyText && (
              <text
                className="chart-empty"
                x={(M.left + width - right) / 2}
                y={(M.top + plotBottom) / 2}
                textAnchor="middle"
              >
                {props.emptyText}
              </text>
            )}

            <rect
              className="chart-hit"
              // Reaches past the plot so that a point on its edge, such as the birth weight, is easy to hit.
              x={M.left - 14}
              y={M.top}
              width={Math.max(0, width - right - M.left + 28)}
              height={plotBottom - M.top}
              onPointerMove={showNearest}
              // A tap moves no pointer. A touch that scrolls the page is cancelled and never gets here.
              onPointerUp={showNearest}
              onPointerLeave={(e) => {
                // Lifting a finger also "leaves"; the details must outlast the tap to be read.
                if (e.pointerType !== "touch") setActive(null);
              }}
              // The browser took over the touch to scroll the page.
              onPointerCancel={() => setActive(null)}
            />
          </svg>
        )}
        <div className="sr-only" aria-live="polite">
          {active ? props.renderTooltip(active.point) : null}
        </div>
        {active && (
          <div
            className="chart-tooltip"
            aria-hidden="true"
            style={
              compact
                ? {
                    // Too narrow for a side placement: go above or below the point, and shift sideways
                    // in proportion to its position so the box never leaves the chart.
                    left: ax,
                    top: ay > height / 2 ? ay - 16 : ay + 16,
                    transform: `translate(${(-100 * ax) / width}%, ${ay > height / 2 ? "-100%" : "0"})`,
                  }
                : {
                    left: ax > width - 240 ? ax - 14 : ax + 14,
                    top: Math.min(Math.max(ay - 24, 4), height - 120),
                    transform: ax > width - 240 ? "translateX(-100%)" : undefined,
                  }
            }
          >
            {props.renderTooltip(active.point)}
          </div>
        )}
      </figure>
    </div>
  );
}
