import { type ReactNode, useEffect, useId, useRef } from "react";

/** A radio group drawn as a segmented control; native radios give arrow-key support. */
export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: ReactNode; title?: string }>;
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="segmented">
      <legend className="sr-only">{props.label}</legend>
      {props.options.map((o) => (
        <label key={o.value} title={o.title}>
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={o.value === props.value}
            onChange={() => props.onChange(o.value)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function Control(props: { label: string; children: ReactNode }) {
  return (
    <div className="control">
      <span className="control-label">{props.label}</span>
      {props.children}
    </div>
  );
}

export function Dialog(props: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const edited = useRef(false);
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    edited.current = false;
    if (props.open && !el.open) el.showModal();
    if (!props.open && el.open) el.close();
  }, [props.open]);
  // A stray tap beside the form or the phone's back gesture must not throw away what was typed.
  const mayClose = () => !edited.current || confirm("Close without saving? Your changes will be lost.");
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape already closes a native dialog; the click only handles the backdrop.
    <dialog
      ref={ref}
      className={props.wide ? "dialog dialog-wide" : "dialog"}
      onInput={() => {
        edited.current = true;
      }}
      onCancel={(e) => {
        if (!e.cancelable) return;
        e.preventDefault();
        if (mayClose()) props.onClose();
      }}
      onClose={() => {
        if (!props.open) return;
        // Browsers let a repeated Escape or back gesture skip the cancel event, so ask here as well.
        if (mayClose()) props.onClose();
        else ref.current?.showModal();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === ref.current;
      }}
      // Selecting text and letting go outside the form is a click on the dialog too.
      onClick={(e) => e.target === ref.current && pressedBackdrop.current && mayClose() && props.onClose()}
      aria-labelledby="dialog-title"
    >
      {props.open && (
        <div className="dialog-body">
          <header className="dialog-header">
            <h2 id="dialog-title">{props.title}</h2>
            <button
              type="button"
              className="icon-button"
              aria-label="Close"
              onClick={() => mayClose() && props.onClose()}
            >
              <Icon name="close" />
            </button>
          </header>
          {props.children}
        </div>
      )}
    </dialog>
  );
}

export function Field(props: {
  label: string;
  hint?: ReactNode;
  error?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className={props.error ? "field field-error" : "field"}>
      <label htmlFor={props.htmlFor}>{props.label}</label>
      {props.children}
      {props.error ? (
        <p className="field-message" role="alert">
          {props.error}
        </p>
      ) : (
        props.hint && <p className="field-hint">{props.hint}</p>
      )}
    </div>
  );
}

export function KidDot({ color }: { color: string }) {
  return <span className="kid-dot" style={{ background: color }} aria-hidden="true" />;
}

const ICONS = {
  plus: "M8 3v10M3 8h10",
  close: "M4 4l8 8M12 4l-8 8",
  edit: "M10.5 3.5l2 2L6 12H4v-2l6.5-6.5z",
  trash: "M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.5 8h5l.5-8",
  download: "M8 2.5v7.5M5 7l3 3 3-3M3 12.5h10",
  copy: "M5.5 5.5h7v7h-7zM10.5 5.5v-2h-7v7h2",
  check: "M3.5 8.5l3 3 6-7",
} as const;

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function LineKey({ color, ghost }: { color: string; ghost?: boolean }) {
  return (
    <span className={ghost ? "line-key line-key-ghost" : "line-key"} style={{ background: color }} aria-hidden="true" />
  );
}
