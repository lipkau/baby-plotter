import { useMemo, useRef, useState } from "react";
import type { Entry, Kid, Metric } from "../../../shared/types.ts";
import { useMe } from "../api.ts";
import { RangeControl, ReferenceControl, useRange, useReferenceSet } from "../components/ChartControls.tsx";
import { CopyChartButton } from "../components/CopyChartButton.tsx";
import { EntryTable } from "../components/EntryTable.tsx";
import { type ChartLink, type ChartSeries, GrowthChart } from "../components/GrowthChart.tsx";
import { Control, Icon, LineKey, Segmented } from "../components/ui.tsx";
import { useOpenDialog } from "../dialogs.tsx";
import { formatPercentile, REFERENCE_SETS, type Score, SOURCES, sourcesInRange } from "../growth/reference.ts";
import {
  type AgeBasis,
  daysEarly,
  formatAge,
  formatAgeOn,
  formatDate,
  formatGestationalAge,
  gestationalAgeDays,
  isPreterm,
  todayIso,
} from "../lib/age.ts";
import { formatValue, formatZ, METRIC_INFO, METRICS, metricValue, ownerNames } from "../lib/format.ts";
import { kidColor } from "../lib/palette.ts";
import { kidPoints, type PlotPoint, xDomain } from "../lib/series.ts";
import { useSetting } from "../lib/settings.ts";

type KidBasis = AgeBasis | "both";

export function KidPage({ kid, entries }: { kid: Kid; entries: Entry[] }) {
  const openDialog = useOpenDialog();
  const hasAccounts = Boolean(useMe().data?.user);
  const [metric, setMetric] = useState<Metric>("weight");
  const chartPanel = useRef<HTMLDivElement>(null);
  const [set] = useReferenceSet();
  const [range] = useRange();
  const [savedBasis, setBasis] = useSetting<KidBasis>("kid-basis", "both", ["actual", "corrected", "both"]);
  const early = daysEarly(kid);
  const hasCorrection = isPreterm(kid);
  const basis: KidBasis = hasCorrection ? savedBasis : "actual";
  const primary: AgeBasis = basis === "both" ? "corrected" : basis;
  const color = kidColor(kid.color);
  const kidEntries = useMemo(() => entries.filter((e) => e.kidId === kid.id), [entries, kid.id]);

  const main = useMemo(() => kidPoints(kid, kidEntries, metric, primary, set), [kid, kidEntries, metric, primary, set]);
  const ghost = useMemo(
    () => (basis === "both" ? kidPoints(kid, kidEntries, metric, "actual", set) : []),
    [basis, kid, kidEntries, metric, set],
  );
  const domain = useMemo(() => xDomain([...main, ...ghost], range), [main, ghost, range]);

  const series: ChartSeries[] = [
    { id: "main", label: primary === "corrected" ? "Corrected age" : "Actual age", color, points: main },
  ];
  const links: ChartLink[] = [];
  if (basis === "both") {
    series.unshift({ id: "ghost", label: "Actual age", color, points: ghost, ghost: true });
    for (const [i, g] of ghost.entries()) links.push({ key: g.key, color, from: g, to: main[i] });
  }

  const today = todayIso();
  const ga = gestationalAgeDays(kid);
  const latestEntry = [...kidEntries].reverse().find((e) => metricValue(e, metric) !== null);
  const latestValue = latestEntry ? metricValue(latestEntry, metric) : null;
  const scoreOf = (e: Entry, m: Metric, b: AgeBasis) => kidPoints(kid, [e], m, b, set)[0]?.score ?? null;

  const percentileText = (e: Entry, m: Metric) => {
    const parts: string[] = [];
    const bases: AgeBasis[] = hasCorrection && basis === "both" ? ["corrected", "actual"] : [primary];
    for (const b of bases) {
      const s = scoreOf(e, m, b);
      if (s) parts.push(`${formatPercentile(s.percentile)}${bases.length > 1 ? ` ${b}` : ""}`);
    }
    return parts.join(" · ");
  };

  const pcts = REFERENCE_SETS[set].percentiles;
  const sources = sourcesInRange(set, metric, kid.sex, domain[0], domain[1]);

  return (
    <>
      <section className="kid-head">
        <div className="kid-title">
          <h1>{kid.name}</h1>
          {kid.canEdit && (
            <button type="button" className="button button-quiet" onClick={() => openDialog({ kind: "kid", kid })}>
              <Icon name="edit" />
              Edit
            </button>
          )}
        </div>
        <p className="subtle">
          {kid.sex === "female" ? "Girl" : "Boy"}, {formatAgeOn(kid, today, "actual")} old
          {hasCorrection && `, ${formatAgeOn(kid, today, "corrected")} corrected`}
        </p>
      </section>

      <div className="filters">
        {hasCorrection && (
          <Control label="Age">
            <Segmented
              label="Plot by age"
              value={basis}
              onChange={setBasis}
              options={[
                { value: "actual", label: "Actual", title: "Age since birth" },
                { value: "corrected", label: "Corrected", title: "Age since the due date" },
                { value: "both", label: "Both", title: "Show both, linked" },
              ]}
            />
          </Control>
        )}
        <RangeControl />
        <ReferenceControl />
      </div>

      <section className="split">
        <aside className="summary">
          <div className="hero">
            <p className="hero-value">{latestValue !== null ? formatValue(metric, latestValue) : "—"}</p>
            <p className="subtle">
              {latestEntry
                ? `${METRIC_INFO[metric].label}, ${formatDate(latestEntry.date)}`
                : `No ${METRIC_INFO[metric].label.toLowerCase()} recorded yet`}
            </p>
          </div>

          <ul className="metric-list" aria-label="Measurements">
            {METRICS.map((m) => {
              const last = [...kidEntries].reverse().find((e) => metricValue(e, m) !== null);
              const lastValue = last ? metricValue(last, m) : null;
              const s = last ? scoreOf(last, m, primary) : null;
              const count = kidEntries.filter((e) => metricValue(e, m) !== null).length;
              return (
                <li key={m}>
                  <button type="button" className="metric-row" aria-pressed={m === metric} onClick={() => setMetric(m)}>
                    <span className="metric-row-main">
                      <span className="metric-name">{METRIC_INFO[m].label}</span>
                      <span className="metric-value">{lastValue !== null ? formatValue(m, lastValue) : "—"}</span>
                    </span>
                    <span className="metric-row-sub">
                      <span>
                        {count} {count === 1 ? "measurement" : "measurements"}
                      </span>
                      <span>{last ? percentileText(last, m) : ""}</span>
                    </span>
                    <PercentileBar score={s} color={color} />
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div className="chart-panel" ref={chartPanel}>
          <div className="chart-head">
            <h2 className="section-title">{METRIC_INFO[metric].label} for age</h2>
            <div className="chart-tools">
              {basis === "both" && (
                <ul className="legend">
                  <li>
                    <LineKey color={color} />
                    Corrected age
                  </li>
                  <li>
                    <LineKey color={color} ghost />
                    Actual age
                  </li>
                </ul>
              )}
              <CopyChartButton panel={chartPanel} heading={`${kid.name}: ${METRIC_INFO[metric].label} for age`} />
            </div>
          </div>
          <GrowthChart
            metric={metric}
            mode="value"
            domain={domain}
            reference={{ set, sex: kid.sex }}
            percentiles={pcts}
            series={series}
            links={links}
            zeroLabel={basis === "actual" ? "Birth" : basis === "corrected" ? "Due" : "0"}
            ariaLabel={`${kid.name}'s ${METRIC_INFO[metric].label.toLowerCase()} against ${REFERENCE_SETS[set].label} percentiles`}
            emptyText={`No ${METRIC_INFO[metric].label.toLowerCase()} measurements yet`}
            renderTooltip={(p) => <PointTooltip point={p} metric={metric} hasCorrection={hasCorrection} />}
          />
          <p className="chart-foot">
            Curves show P{pcts.join(", P")} from {sources.map((s) => SOURCES[s].label).join(", ")}.
            {sources.length > 1 && " Where the source changes, the curves step."}
            {basis === "both" &&
              " Each measurement appears twice: at actual age (faded) and at corrected age, joined by a line."}
          </p>
        </div>
      </section>

      <section className="facts" aria-label="Details">
        <Fact label="Born" value={formatDate(kid.birthDate)} />
        <Fact label="Due date" value={kid.dueDate ? formatDate(kid.dueDate) : "Not set"} />
        {ga !== null && <Fact label="Gestation at birth" value={`${formatGestationalAge(ga)} weeks`} />}
        {early > 0 && <Fact label="Born early by" value={formatAge(early)} />}
        <Fact label="Measurements" value={String(kidEntries.length)} />
        {hasAccounts && <Fact label={kid.owners.length > 1 ? "Owners" : "Owner"} value={ownerNames(kid)} />}
      </section>

      <section className="table-section">
        <div className="section-head">
          <h2 className="section-title">Measurements</h2>
          {kid.canEdit && (
            <button type="button" className="button" onClick={() => openDialog({ kind: "entry", kidId: kid.id })}>
              <Icon name="plus" />
              Add
            </button>
          )}
        </div>
        <EntryTable
          kids={[kid]}
          entries={kidEntries}
          set={set}
          basis={primary}
          showAge
          emptyText={`No measurements for ${kid.name} yet.${kid.canEdit ? " Add the birth measurements to start the chart." : ""}`}
        />
      </section>
    </>
  );
}

function PercentileBar({ score, color }: { score: Score | null; color: string }) {
  return (
    <span className="pbar" aria-hidden="true">
      {score && <span style={{ width: `${Math.max(2, score.percentile)}%`, background: color }} />}
    </span>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="fact">
      <span className="fact-label">{label}</span>
      <span className="fact-value">{value}</span>
    </div>
  );
}

export function PointTooltip({
  point,
  metric,
  hasCorrection,
}: {
  point: PlotPoint;
  metric: Metric;
  hasCorrection: boolean;
}) {
  const { kid, entry, score } = point;
  return (
    <>
      <p className="tt-value">{formatValue(metric, point.value)}</p>
      {score && (
        <p className="tt-line">
          {formatPercentile(score.percentile)}, z {formatZ(score.z)}
          {hasCorrection && ` at ${point.basis} age`}
        </p>
      )}
      <p className="tt-line tt-muted">
        {formatDate(entry.date)}
        {entry.event && `, ${entry.event}`}
      </p>
      <p className="tt-line tt-muted">
        {formatAgeOn(kid, entry.date, "actual")} old
        {hasCorrection && `, ${formatAgeOn(kid, entry.date, "corrected")} corrected`}
      </p>
    </>
  );
}
