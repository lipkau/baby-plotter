import { type FormEvent, useId, useState } from "react";
import type { Kid, Sex } from "../../../shared/types.ts";
import { RequestError, useDeleteKid, useSaveKid } from "../api.ts";
import { dayNumber, formatGestationalAge, TERM_DAYS, todayIso } from "../lib/age.ts";
import { KID_COLORS } from "../lib/palette.ts";
import { Field, Segmented } from "./ui.tsx";

interface Props {
  kid?: Kid;
  onDone: (result?: { saved?: Kid; deleted?: boolean }) => void;
}

function describeGestation(birthDate: string, dueDate: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return undefined;
  const early = dayNumber(dueDate) - dayNumber(birthDate);
  const ga = TERM_DAYS - early;
  if (ga < 0 || ga > 50 * 7) return undefined;
  const weeks = Math.floor(Math.abs(early) / 7);
  const days = Math.abs(early) % 7;
  const span = [weeks && `${weeks} ${weeks === 1 ? "week" : "weeks"}`, days && `${days} ${days === 1 ? "day" : "days"}`]
    .filter(Boolean)
    .join(" ");
  if (early === 0) return `Born at ${formatGestationalAge(ga)} weeks, on the due date.`;
  return `Born at ${formatGestationalAge(ga)} weeks, ${span} ${early > 0 ? "early" : "late"}.`;
}

export function KidForm({ kid, onDone }: Props) {
  const id = useId();
  const [name, setName] = useState(kid?.name ?? "");
  const [sex, setSex] = useState<Sex | "">(kid?.sex ?? "");
  const [birthDate, setBirthDate] = useState(kid?.birthDate ?? "");
  const [dueDate, setDueDate] = useState(kid?.dueDate ?? "");
  const [color, setColor] = useState<number | undefined>(kid?.color);
  const save = useSaveKid();
  const remove = useDeleteKid();
  const issues = save.error instanceof RequestError ? save.error.issues : {};

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      { id: kid?.id, name, sex: sex as Sex, birthDate, dueDate: dueDate || null, color },
      { onSuccess: (saved) => onDone({ saved }) },
    );
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Name" htmlFor={`${id}-name`} error={issues.name}>
        <input
          id={`${id}-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          required
          autoComplete="off"
        />
      </Field>

      <div className={issues.sex ? "field field-error" : "field"}>
        <span className="field-label">Sex</span>
        <Segmented
          label="Sex"
          value={sex as Sex}
          onChange={setSex}
          options={[
            { value: "female", label: "Girl" },
            { value: "male", label: "Boy" },
          ]}
        />
        {issues.sex ? (
          <p className="field-message">{issues.sex}</p>
        ) : (
          <p className="field-hint">Boys and girls have separate growth curves.</p>
        )}
      </div>

      <div className="form-row">
        <Field label="Birth date" htmlFor={`${id}-birth`} error={issues.birthDate}>
          <input
            id={`${id}-birth`}
            type="date"
            value={birthDate}
            max={todayIso()}
            onChange={(e) => setBirthDate(e.target.value)}
            required
          />
        </Field>
        <Field
          label="Due date"
          htmlFor={`${id}-due`}
          error={issues.dueDate}
          hint={describeGestation(birthDate, dueDate) ?? "Optional. Lets you plot early babies by corrected age."}
        >
          <input id={`${id}-due`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>

      <fieldset className="field">
        <legend>Colour</legend>
        <div className="swatches">
          {KID_COLORS.map((c, i) => (
            <label key={c.hex} className="swatch" title={c.name}>
              <input
                type="radio"
                name={`${id}-color`}
                checked={color === i}
                onChange={() => setColor(i)}
                aria-label={c.name}
              />
              <span style={{ background: c.hex }} />
            </label>
          ))}
        </div>
        {color === undefined && <p className="field-hint">Leave empty to pick the next unused colour.</p>}
      </fieldset>

      {save.error && !Object.keys(issues).length && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}

      <footer className="form-actions">
        {kid && (
          <button
            type="button"
            className="button button-danger"
            disabled={remove.isPending}
            onClick={() => {
              if (confirm(`Delete ${kid.name} and all of ${kid.name}'s measurements? This cannot be undone.`)) {
                remove.mutate(kid.id, { onSuccess: () => onDone({ deleted: true }) });
              }
            }}
          >
            Delete kid
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="button" onClick={() => onDone()}>
          Cancel
        </button>
        <button type="submit" className="button button-primary" disabled={save.isPending}>
          {kid ? "Save changes" : "Add kid"}
        </button>
      </footer>
    </form>
  );
}
