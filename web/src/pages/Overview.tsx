import { useMemo } from "react";
import { Link } from "wouter";
import type { Entry, Kid, Metric } from "../../../shared/types.ts";
import { useMe } from "../api.ts";
import { RangeControl, ReferenceControl, useRange, useReferenceSet } from "../components/ChartControls.tsx";
import { EntryTable } from "../components/EntryTable.tsx";
import { type ChartSeries, GrowthChart } from "../components/GrowthChart.tsx";
import { Control, Icon, LineKey, Segmented } from "../components/ui.tsx";
import { useOpenDialog } from "../dialogs.tsx";
import { formatPercentile, normalCdf, REFERENCE_SETS, SOURCES, sourcesInRange } from "../growth/reference.ts";
import { type AgeBasis, formatAgeOn, isPreterm, todayIso } from "../lib/age.ts";
import { formatValue, formatZ, METRIC_INFO, METRICS, metricValue } from "../lib/format.ts";
import { kidColor } from "../lib/palette.ts";
import { readSelection, sameIds, writeSelection } from "../lib/selection.ts";
import { interpolate, kidPoints, latest, type PlotPoint, xDomain } from "../lib/series.ts";
import { useSetting, useStored } from "../lib/settings.ts";

type Mode = "z" | "value";

export function Overview({ kids, entries }: { kids: Kid[]; entries: Entry[] }) {
  const openDialog = useOpenDialog();
  const [metric, setMetric] = useSetting<Metric>("overview-metric", "weight", METRICS);
  const [mode, setMode] = useSetting<Mode>("overview-mode", "z", ["z", "value"]);
  const [basis, setBasis] = useSetting<AgeBasis>("overview-basis", "corrected", ["actual", "corrected"]);
  const [set] = useReferenceSet();
  const [range] = useRange();
  const userId = useMe().data?.user?.id;
  const [savedKids, saveKids] = useStored("overview-kids");

  const allIds = kids.map((k) => k.id);
  const myIds = kids.filter((k) => k.owners.some((o) => o.id === userId)).map((k) => k.id);
  const selected = readSelection(savedKids, allIds);
  const select = (ids: number[]) => saveKids(writeSelection(ids, allIds));
  const visible = kids.filter((k) => selected.includes(k.id));
  const only = kids.length > 1 && visible.length === 1 ? visible[0] : null;
  const pointsByKid = useMemo(
    () => new Map(kids.map((k) => [k.id, kidPoints(k, entries, metric, basis, set)])),
    [kids, entries, metric, basis, set],
  );
  const series: ChartSeries[] = visible.map((k) => ({
    id: String(k.id),
    label: k.name,
    color: kidColor(k.color),
    points: pointsByKid.get(k.id) ?? [],
  }));
  const domain = useMemo(
    () =>
      xDomain(
        series.flatMap((s) => s.points),
        range,
      ),
    [series, range],
  );

  if (!kids.length) return <Welcome onAdd={() => openDialog({ kind: "kid" })} />;

  const sexes = new Set(visible.map((k) => k.sex));
  const sharedSex = sexes.size === 1 ? visible[0].sex : null;
  const anyCorrection = kids.some(isPreterm);
  const showsCorrection = basis === "corrected" && visible.some(isPreterm);
  const today = todayIso();
  const pcts = REFERENCE_SETS[set].percentiles;
  const sources = sharedSex ? sourcesInRange(set, metric, sharedSex, domain[0], domain[1]) : [];
  const ageWord = showsCorrection ? "corrected age" : "age";
  const title =
    mode === "z"
      ? `${METRIC_INFO[metric].label} percentile by ${ageWord}`
      : `${METRIC_INFO[metric].label} by ${ageWord}`;

  const groups = [
    { value: "all", label: "All kids", ids: allIds },
    ...(myIds.length && myIds.length < allIds.length ? [{ value: "mine", label: "My kids", ids: myIds }] : []),
  ];

  return (
    <>
      <h1 className="sr-only">Overview</h1>
      <div className="filters">
        <Control label="Measure">
          <Segmented
            label="Measurement"
            value={metric}
            onChange={setMetric}
            options={METRICS.map((m) => ({ value: m, label: METRIC_INFO[m].short }))}
          />
        </Control>
        <Control label="Show">
          <Segmented
            label="Show"
            value={mode}
            onChange={setMode}
            options={[
              {
                value: "z",
                label: "Percentile",
                title: "Position relative to the reference; compares boys and girls fairly",
              },
              { value: "value", label: "Value", title: "Raw kilograms or centimetres" },
            ]}
          />
        </Control>
        {anyCorrection && (
          <Control label="Age">
            <Segmented
              label="Plot by age"
              value={basis}
              onChange={setBasis}
              options={[
                { value: "actual", label: "Actual", title: "Age since birth" },
                { value: "corrected", label: "Corrected", title: "Age since the due date, for kids born early" },
              ]}
            />
          </Control>
        )}
        <RangeControl />
        <ReferenceControl />
      </div>

      <section className="split">
        <aside className="summary">
          {kids.length > 1 && (
            <Segmented
              label="Kids to show"
              value={groups.find((g) => sameIds(g.ids, selected))?.value ?? ""}
              onChange={(value) => select(groups.find((g) => g.value === value)?.ids ?? allIds)}
              options={groups}
            />
          )}
          <ul className="kid-list" aria-label="Kids">
            {kids.map((k) => {
              const last = latest(entries, k.id, metric);
              const v = last ? metricValue(last, metric) : null;
              const s = last ? kidPoints(k, [last], metric, basis, set)[0]?.score : null;
              const corrected = isPreterm(k);
              const shown = selected.includes(k.id);
              return (
                <li key={k.id} className={shown ? "kid-row" : "kid-row kid-row-off"}>
                  <label className="kid-toggle" title={shown ? `Hide ${k.name}` : `Show ${k.name}`}>
                    <input
                      type="checkbox"
                      checked={shown}
                      onChange={() => select(shown ? selected.filter((id) => id !== k.id) : [...selected, k.id])}
                      style={{ accentColor: kidColor(k.color) }}
                    />
                    <span className="sr-only">Show {k.name}</span>
                  </label>
                  <div className="kid-row-text">
                    <div className="kid-row-title">
                      <Link href={`/kids/${k.id}`} className="kid-name" title={`Open ${k.name}'s page`}>
                        {k.name}
                      </Link>
                      {kids.length > 1 && (
                        <button
                          type="button"
                          className="kid-only"
                          aria-label={`Show only ${k.name}`}
                          aria-pressed={only === k}
                          onClick={() => select(only === k ? allIds : [k.id])}
                        >
                          Only
                        </button>
                      )}
                    </div>
                    <span className="subtle">
                      {formatAgeOn(k, today, "actual")}
                      {corrected && `, ${formatAgeOn(k, today, "corrected")} corrected`}
                    </span>
                  </div>
                  <div className="kid-row-value">
                    <span>{v !== null ? formatValue(metric, v) : "—"}</span>
                    <span className="subtle">{s ? formatPercentile(s.percentile) : ""}</span>
                  </div>
                </li>
              );
            })}
          </ul>
          <button type="button" className="button button-quiet" onClick={() => openDialog({ kind: "kid" })}>
            <Icon name="plus" />
            Add kid
          </button>
        </aside>

        <div className="chart-panel">
          <div className="chart-head">
            <h2 className="section-title">{title}</h2>
            {visible.length > 1 && (
              <ul className="legend">
                {visible.map((k) => (
                  <li key={k.id}>
                    <LineKey color={kidColor(k.color)} />
                    {k.name}
                  </li>
                ))}
              </ul>
            )}
            {only && (
              <Link href={`/kids/${only.id}`} className="kid-link">
                Open {only.name}'s page
              </Link>
            )}
          </div>
          <GrowthChart
            metric={metric}
            mode={mode}
            domain={domain}
            reference={sharedSex ? { set, sex: sharedSex } : null}
            percentiles={pcts}
            series={series}
            zeroLabel={showsCorrection ? "Due" : "Birth"}
            ariaLabel={title}
            // With several kids the labels would not say whose they are.
            showEvents={visible.length === 1}
            emptyText={
              visible.length ? `No ${METRIC_INFO[metric].label.toLowerCase()} measurements yet` : "No kids selected"
            }
            renderTooltip={(p) => <CompareTooltip point={p} metric={metric} mode={mode} series={series} />}
          />
          <p className="chart-foot">
            {mode === "z"
              ? `Each kid against the ${REFERENCE_SETS[set].label} reference for their own sex. Bands mark P${pcts[0]}–P${pcts.at(-1)} and P${pcts[1]}–P${pcts.at(-2)}.`
              : sharedSex
                ? `Curves show P${pcts.join(", P")} for ${sharedSex === "female" ? "girls" : "boys"} from ${sources.map((s) => SOURCES[s].label).join(", ")}.`
                : "Reference curves are hidden because boys and girls have different curves. Switch to Percentile to compare against them."}
          </p>
        </div>
      </section>

      <section className="table-section">
        <div className="section-head">
          <h2 className="section-title">{only ? `${only.name}'s latest measurements` : "Latest measurements"}</h2>
        </div>
        <EntryTable
          kids={visible}
          entries={entries.filter((e) => selected.includes(e.kidId))}
          set={set}
          basis={basis}
          showAge={only !== null}
          limit={10}
          emptyText={visible.length ? "No measurements yet." : "No kids selected."}
        />
      </section>
    </>
  );
}

function CompareTooltip({
  point,
  metric,
  mode,
  series,
}: {
  point: PlotPoint;
  metric: Metric;
  mode: Mode;
  series: ChartSeries[];
}) {
  const { kid, entry, score } = point;
  const others = series
    .filter((s) => s.id !== String(kid.id))
    .flatMap((s) => {
      const v = interpolate(s.points, point.x, (p) => (mode === "z" ? (p.score?.z ?? null) : p.value));
      return v === null ? [] : [{ s, v }];
    });
  return (
    <>
      <p className="tt-value">{formatValue(metric, point.value)}</p>
      {score && (
        <p className="tt-line">
          {formatPercentile(score.percentile)}, z {formatZ(score.z)}
        </p>
      )}
      <p className="tt-line tt-muted">
        {kid.name}, {formatAgeOn(kid, entry.date, point.basis)}
        {point.basis === "corrected" && isPreterm(kid) ? " corrected" : ""}
        {entry.event && `, ${entry.event}`}
      </p>
      {others.length > 0 && (
        <div className="tt-others">
          <p className="tt-line tt-muted">Others at this age (interpolated)</p>
          {others.map(({ s, v }) => (
            <p key={s.id} className="tt-line">
              <LineKey color={s.color} />
              {mode === "z" ? formatPercentile(normalCdf(v) * 100) : formatValue(metric, v)}{" "}
              <span className="tt-muted">{s.label}</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

function Welcome({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="welcome">
      <h1>Plot how your kids grow</h1>
      <p>
        Add each kid with their birth date, and their due date if they arrived early. Then record weight, length and
        head circumference to see them against WHO or German percentile curves, at actual or corrected age.
      </p>
      <div className="welcome-actions">
        <button type="button" className="button button-primary" onClick={onAdd}>
          <Icon name="plus" />
          Add a kid
        </button>
        <Link href="/settings#import" className="button">
          Import from Baby Buddy
        </Link>
      </div>
    </section>
  );
}
