import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Entry, Kid, Metric } from "../../../shared/types.ts";
import { formError, isSignedOut, RequestError, useDeleteEntry, useSaveEntry } from "../api.ts";
import { formatPercentile, REFERENCE_SETS, type ReferenceSetId, score } from "../growth/reference.ts";
import { ageDays, formatAgeOn, isPreterm, todayIso } from "../lib/age.ts";
import { type EntryDraft, keepDraft } from "../lib/draft.ts";
import { formatNumber, isGrams, METRIC_INFO, METRICS, parseDecimal, parseWeightKg } from "../lib/format.ts";
import { kidColor } from "../lib/palette.ts";
import { useSetting } from "../lib/settings.ts";
import { Field, KidDot } from "./ui.tsx";

const U_EXAMS = ["U1", "U2", "U3", "U4", "U5", "U6", "U7", "U7a", "U8", "U9", "U10", "U11", "J1"];
/** Form fields that show their own error. */
const FIELDS = ["date", "event", "note", ...METRICS.map((m) => METRIC_INFO[m].field)];

interface Props {
  /** Unset when the app runs without user accounts. */
  userId?: number;
  kids: Kid[];
  entries: Entry[];
  initial: { kidId?: number; entry?: Entry; draft?: EntryDraft };
  onDone: () => void;
}

export function EntryForm({ userId, kids, entries, initial, onDone }: Props) {
  const id = useId();
  const editing = initial.entry;
  const editable = kids.filter((k) => k.canEdit);
  const [start] = useState<EntryDraft>(
    () =>
      initial.draft ?? {
        entryId: editing?.id,
        kidId: editing?.kidId ?? initial.kidId ?? editable[0]?.id,
        date: editing?.date ?? todayIso(),
        event: editing?.event ?? "",
        note: editing?.note ?? "",
        values: {
          weight: editing?.weightKg != null ? String(editing.weightKg) : "",
          length: editing?.lengthCm != null ? String(editing.lengthCm) : "",
          head: editing?.headCm != null ? String(editing.headCm) : "",
        },
      },
  );
  const [kidId, setKidId] = useState(start.kidId);
  const [date, setDate] = useState(start.date);
  const [event, setEvent] = useState(start.event);
  const [note, setNote] = useState(start.note);
  const [values, setValues] = useState(start.values);
  const [set] = useSetting<ReferenceSetId>("reference", "who", ["who", "de"]);
  const saved = useRef(false);
  const save = useSaveEntry(() => {
    saved.current = true;
  });
  const remove = useDeleteEntry();
  const [unparsed, setUnparsed] = useState<Partial<Record<string, string>>>({});
  const issues = { ...(save.error instanceof RequestError ? save.error.issues : {}), ...unparsed };
  const saveError = formError(save.error, FIELDS);
  const kid = editable.find((k) => k.id === kidId);

  const parsed: Record<Metric, number | null> = {
    weight: parseWeightKg(values.weight),
    length: parseDecimal(values.length),
    head: parseDecimal(values.head),
  };

  // The signed-out page replaces the form when the session ends. Closing the form never keeps anything.
  useEffect(() => () => {
    if (userId === undefined || saved.current || !isSignedOut()) return;
    const draft: EntryDraft = { entryId: editing?.id, kidId, date, event, note, values };
    if (initial.draft || JSON.stringify(draft) !== JSON.stringify(start)) keepDraft(userId, draft);
  });

  const eventOptions = useMemo(() => {
    const used = entries.map((e) => e.event).filter((e): e is string => !!e);
    return [...new Set([...U_EXAMS, ...used])];
  }, [entries]);

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const preterm = kid ? isPreterm(kid) : false;

  const hint = (metric: Metric) => {
    const v = parsed[metric];
    if (!kid || !validDate || v === null || v <= 0) return metric === "weight" ? "kg or grams" : undefined;
    const parts: string[] = [];
    if (metric === "weight" && isGrams(values.weight)) {
      parts.push(`${formatNumber("weight", v)} kg`);
    }
    const basis = preterm ? (["corrected", "actual"] as const) : (["actual"] as const);
    for (const b of basis) {
      const s = score(set, metric, kid.sex, ageDays(kid, date, b), v);
      if (s) parts.push(`${formatPercentile(s.percentile)}${preterm ? ` ${b}` : ""}`);
    }
    return parts.join(" · ") || undefined;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!kid) return;
    // Text that is not a number would otherwise be sent as "no value" and silently dropped.
    const invalid = Object.fromEntries(
      METRICS.filter((m) => values[m].trim() && parsed[m] === null).map((m) => [
        METRIC_INFO[m].field,
        `Enter a number in ${METRIC_INFO[m].unit}${m === "weight" ? " or grams" : ""}, e.g. ${m === "weight" ? "3.45" : "51.5"}`,
      ]),
    );
    setUnparsed(invalid);
    if (Object.keys(invalid).length) {
      save.reset();
      return;
    }
    save.mutate(
      {
        id: editing?.id,
        kidId: kid.id,
        date,
        event: event.trim() || null,
        note: note.trim() || null,
        weightKg: parsed.weight,
        lengthCm: parsed.length,
        headCm: parsed.head,
      },
      { onSuccess: onDone },
    );
  };

  if (!kid) return <p className="muted">Add a kid first, then record measurements.</p>;

  return (
    <form className="form" onSubmit={submit} noValidate>
      {initial.draft && (
        <p className="notice" role="status">
          You were signed out before this was saved. Check the values and save them.
        </p>
      )}
      {kids.length > 1 && (
        <fieldset className="field">
          <legend>Kid</legend>
          <div className="choice-row">
            {editable.map((k) => (
              <label key={k.id} className="choice">
                <input type="radio" name={`${id}-kid`} checked={k.id === kidId} onChange={() => setKidId(k.id)} />
                <KidDot color={kidColor(k.color)} />
                {k.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="form-row">
        <Field
          label="Date"
          htmlFor={`${id}-date`}
          error={issues.date}
          hint={
            validDate && date >= kid.birthDate ? `${kid.name} was ${formatAgeOn(kid, date, "actual")} old` : undefined
          }
        >
          <input
            id={`${id}-date`}
            type="date"
            value={date}
            max={todayIso()}
            min={kid.birthDate}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </Field>
        <Field label="Event" htmlFor={`${id}-event`} error={issues.event} hint="Optional, e.g. U3">
          <input
            id={`${id}-event`}
            list={`${id}-events`}
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            maxLength={40}
            autoComplete="off"
          />
          <datalist id={`${id}-events`}>
            {eventOptions.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </Field>
      </div>

      <div className="form-row form-row-3">
        {METRICS.map((m) => {
          const field = METRIC_INFO[m].field;
          return (
            <Field
              key={m}
              label={`${METRIC_INFO[m].short} (${METRIC_INFO[m].unit})`}
              htmlFor={`${id}-${m}`}
              error={issues[field]}
              hint={hint(m)}
            >
              <input
                id={`${id}-${m}`}
                inputMode="decimal"
                value={values[m]}
                onChange={(e) => setValues({ ...values, [m]: e.target.value })}
                autoComplete="off"
                placeholder={m === "weight" ? "3.45" : m === "length" ? "51.0" : "35.0"}
              />
            </Field>
          );
        })}
      </div>
      <p className="form-note">
        Fill in whatever was measured. Percentiles use the {REFERENCE_SETS[set].label} reference.
      </p>

      <Field label="Note" htmlFor={`${id}-note`} error={issues.note}>
        <textarea id={`${id}-note`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </Field>

      {saveError && (
        <p className="form-error" role="alert">
          {saveError}
        </p>
      )}
      {remove.error && (
        <p className="form-error" role="alert">
          {remove.error.message}
        </p>
      )}

      <footer className="form-actions">
        {editing && (
          <button
            type="button"
            className="button button-danger"
            disabled={remove.isPending}
            onClick={() => {
              if (confirm("Delete this measurement?")) remove.mutate(editing.id, { onSuccess: onDone });
            }}
          >
            Delete
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="button" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="button button-primary" disabled={save.isPending}>
          {editing ? "Save changes" : "Save measurement"}
        </button>
      </footer>
    </form>
  );
}
