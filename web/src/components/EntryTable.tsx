import { Link } from "wouter";
import type { Entry, Kid } from "../../../shared/types.ts";
import { useOpenDialog } from "../dialogs.tsx";
import { formatPercentile, type ReferenceSetId, score } from "../growth/reference.ts";
import { type AgeBasis, ageDays, formatAgeOn, formatDate, isPreterm } from "../lib/age.ts";
import { formatNumber, METRIC_INFO, METRICS, metricValue } from "../lib/format.ts";
import { kidColor } from "../lib/palette.ts";
import { Icon, KidDot } from "./ui.tsx";

interface Props {
  kids: Kid[];
  entries: Entry[];
  set: ReferenceSetId;
  basis: AgeBasis;
  showAge?: boolean;
  limit?: number;
  emptyText: string;
}

export function EntryTable({ kids, entries, set, basis, showAge, limit, emptyText }: Props) {
  const openDialog = useOpenDialog();
  const byId = new Map(kids.map((k) => [k.id, k]));
  const rows = [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, limit);
  const multi = kids.length > 1;
  const corrected = basis === "corrected" && kids.some(isPreterm);

  if (!rows.length) return <p className="empty">{emptyText}</p>;

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {multi && <th scope="col">Kid</th>}
            <th scope="col">Date</th>
            {showAge && <th scope="col">Age</th>}
            <th scope="col">Event</th>
            {METRICS.map((m) => (
              <th key={m} scope="col" className="num">
                {METRIC_INFO[m].short} <span className="unit">{METRIC_INFO[m].unit}</span>
              </th>
            ))}
            <th scope="col" className="note-col">
              Note
            </th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const kid = byId.get(e.kidId);
            if (!kid) return null;
            return (
              <tr key={e.id}>
                {multi && (
                  <td>
                    <Link href={`/kids/${kid.id}`} className="kid-link">
                      <KidDot color={kidColor(kid.color)} />
                      {kid.name}
                    </Link>
                  </td>
                )}
                <td className="nowrap">{formatDate(e.date)}</td>
                {showAge && (
                  <td className="nowrap subtle">
                    {formatAgeOn(kid, e.date, "actual")}
                    {isPreterm(kid) && (
                      <span className="age-corrected"> ({formatAgeOn(kid, e.date, "corrected")} corr.)</span>
                    )}
                  </td>
                )}
                <td>{e.event && <span className="tag">{e.event}</span>}</td>
                {METRICS.map((m) => {
                  const v = metricValue(e, m);
                  const s = v === null ? null : score(set, m, kid.sex, ageDays(kid, e.date, basis), v);
                  return (
                    <td key={m} className="num">
                      {v === null ? (
                        <span className="muted">—</span>
                      ) : (
                        <>
                          {formatNumber(m, v)}
                          {s && <span className="pct">{formatPercentile(s.percentile)}</span>}
                        </>
                      )}
                    </td>
                  );
                })}
                <td className="note-col subtle">{e.note}</td>
                <td className="actions">
                  {kid.canEdit && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Edit measurement from ${formatDate(e.date)}`}
                      onClick={() => openDialog({ kind: "entry", entry: e })}
                    >
                      <Icon name="edit" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="table-foot">
        Percentiles at {corrected ? "corrected" : "actual"} age.
        {limit && entries.length > limit && ` Showing the latest ${limit} of ${entries.length}.`}
      </p>
    </div>
  );
}
