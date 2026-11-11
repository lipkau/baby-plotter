import { scaleLinear } from "d3-scale";
import { area, curveMonotoneX, line } from "d3-shape";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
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
  const [active, setActive] = useState<PlotPoint | null>(null);
  const clipId = `clip${useId().replace(/[^\w-]/g, "")}`;
  const compact = width < 640;
  const height = compact ? 300 : 400;
  const right = compact ? 38 : M.right;

  const yOf = (p: PlotPoint) => (mode === "value" ? p.value : (p.score?.z ?? null));

  const curves = useMemo(() => {
    if (mode !== "value" || !reference) return [];
    return percentiles.map((p) => ({
      p,
      segments: percentileCurve(reference.set, metric, reference.sex, normalQuantile(p / 100), domain[0], domain[1]),
    }));
  }, [mode, reference, percentiles, metric, domain]);

  const plotted = useMemo(
    () => series.map((s) => ({ ...s, points: s.points.filter((p) => yOf(p) !== null) })),
    [series, mode],
  );
  const allPoints = useMemo(
    () =>
      plotted
        .flatMap((s) => s.points)
        .filter((p) => p.x >= domain[0] && p.x <= domain[1])
        .sort((a, b) => a.x - b.x),
    [plotted, domain],
  );

  const yDomain = useMemo((): [number, number] => {
    const ys = allPoints.map((p) => yOf(p)!);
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
  }, [allPoints, curves, mode]);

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

  const dataLine = line<PlotPoint>()
    .x((p) => x(p.x))
    .y((p) => y(yOf(p)!))
    .curve(curveMonotoneX);
  const refLine = line<[number, number]>()
    .x((d) => x(d[0]))
    .y((d) => y(d[1]));

  const band = (lower: number, upper: number) => {
    if (mode === "z") {
      const z0 = normalQuantile(lower / 100);
      const z1 = normalQuantile(upper / 100);
      return [`M${x(domain[0])},${y(z0)}H${x(domain[1])}V${y(z1)}H${x(domain[0])}Z`];
    }
    const lo = curves.find((c) => c.p === lower);
    const hi = curves.find((c) => c.p === upper);
    if (!lo || !hi) return [];
    return lo.segments.map((seg, i) => {
      const top = hi.segments[i].points;
      return (
        area<[number, number]>()
          .x((d) => x(d[0]))
          .y0((d) => y(d[1]))
          .y1((_, j) => y(top[j][1]))(seg.points) ?? ""
      );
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
    for (const p of s.points) {
      if (!p.entry.event || p.x < domain[0] || p.x > domain[1]) continue;
      const lx = x(p.x);
      const ly = y(yOf(p)!) - 11;
      if (eventLabels.every((l) => Math.abs(l.x - lx) > 30 || Math.abs(l.y - ly) > 12)) {
        eventLabels.push({ key: p.key, x: lx, y: ly, text: p.entry.event });
      }
    }
  }

  const pickNearest = (mx: number, my: number) => {
    let best: PlotPoint | null = null;
    let bestD = Infinity;
    for (const p of allPoints) {
      const d = Math.abs(x(p.x) - mx) + 0.35 * Math.abs(y(yOf(p)!) - my);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return bestD < 80 ? best : null;
  };

  const onPointerMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    setActive(pickNearest(e.clientX - box.left, e.clientY - box.top));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!allPoints.length) return;
    const i = active ? allPoints.indexOf(active) : -1;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      setActive(allPoints[Math.min(allPoints.length - 1, i + 1)]);
      e.preventDefault();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      setActive(allPoints[Math.max(0, i < 0 ? 0 : i - 1)]);
      e.preventDefault();
    } else if (e.key === "Escape") setActive(null);
  };

  const activeSeries = active ? plotted.find((s) => s.points.includes(active)) : undefined;
  const ax = active ? x(active.x) : 0;
  const ay = active ? y(yOf(active)!) : 0;
  const plotBottom = height - M.bottom;

  return (
    <div className="chart" ref={ref}>
      <div
        className="chart-focus"
        tabIndex={0}
        role="group"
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

            {outer.map((d, i) => (
              <path key={`o${i}`} className="band band-outer" d={d} />
            ))}
            {inner.map((d, i) => (
              <path key={`i${i}`} className="band band-inner" d={d} />
            ))}
            {mode === "z" && <line className="ref-median" x1={M.left} x2={width - right} y1={y(0)} y2={y(0)} />}

            {curves.map((c) =>
              c.segments.map((seg, i) => (
                <path
                  key={`${c.p}-${i}`}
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
              {links.map((l) =>
                yOf(l.from) === null || yOf(l.to) === null ? null : (
                  <line
                    key={l.key}
                    className="chart-link"
                    stroke={l.color}
                    x1={x(l.from.x)}
                    y1={y(yOf(l.from)!)}
                    x2={x(l.to.x)}
                    y2={y(yOf(l.to)!)}
                  />
                ),
              )}
              {plotted.map((s) => (
                <g key={s.id} className={s.ghost ? "series series-ghost" : "series"}>
                  {s.points.length > 1 && <path d={dataLine(s.points) ?? ""} stroke={s.color} />}
                  {s.points.map((p) => (
                    <circle key={p.key} cx={x(p.x)} cy={y(yOf(p)!)} r={s.ghost ? 3 : 4} fill={s.color} />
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

            {active && activeSeries && (
              <g className="chart-active">
                <line x1={ax} x2={ax} y1={M.top} y2={plotBottom} />
                <circle cx={ax} cy={ay} r={6} fill={activeSeries.color} />
              </g>
            )}

            {!allPoints.length && props.emptyText && (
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
              x={M.left}
              y={M.top}
              width={Math.max(0, width - right - M.left)}
              height={plotBottom - M.top}
              onPointerMove={onPointerMove}
              onPointerLeave={() => setActive(null)}
            />
          </svg>
        )}
        <div className="sr-only" aria-live="polite">
          {active ? props.renderTooltip(active) : null}
        </div>
        {active && (
          <div
            className="chart-tooltip"
            aria-hidden="true"
            style={{
              left: ax > width - 240 ? ax - 14 : ax + 14,
              top: Math.min(Math.max(ay - 24, 4), height - 120),
              transform: ax > width - 240 ? "translateX(-100%)" : undefined,
            }}
          >
            {props.renderTooltip(active)}
          </div>
        )}
      </div>
    </div>
  );
}
