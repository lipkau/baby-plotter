import { type FormEvent, useEffect, useId, useState } from "react";
import type {
  BabyBuddyImportRequest,
  BabyBuddyImportResult,
  BabyBuddyPreview,
  Kid,
  Sex,
} from "../../../shared/types.ts";
import { previewBabyBuddy, RequestError, useImportBabyBuddy, useMe } from "../api.ts";
import { RestoreBackup } from "../components/RestoreBackup.tsx";
import { Field, Icon, KidDot, Segmented } from "../components/ui.tsx";
import { useOpenDialog } from "../dialogs.tsx";
import { SOURCES } from "../growth/reference.ts";
import { formatDate, formatGestationalAge, gestationalAgeDays } from "../lib/age.ts";
import { ownerNames, plural } from "../lib/format.ts";
import { kidColor } from "../lib/palette.ts";

export function SettingsPage({ kids }: { kids: Kid[] }) {
  const openDialog = useOpenDialog();
  const hasAccounts = Boolean(useMe().data?.user);

  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <>
      <h1 className="page-title">Settings</h1>

      <section className="settings-section">
        <div className="section-head">
          <h2 className="section-title">Kids</h2>
          <button type="button" className="button" onClick={() => openDialog({ kind: "kid" })}>
            <Icon name="plus" />
            Add kid
          </button>
        </div>
        {kids.length ? (
          <ul className="rows">
            {kids.map((k) => {
              const ga = gestationalAgeDays(k);
              return (
                <li key={k.id} className="row">
                  <KidDot color={kidColor(k.color)} />
                  <span className="row-main">{k.name}</span>
                  <span className="subtle">
                    {k.sex === "female" ? "Girl" : "Boy"}, born {formatDate(k.birthDate)}
                    {ga !== null && ` at ${formatGestationalAge(ga)} weeks`}
                    {hasAccounts && `. Owner: ${ownerNames(k)}`}
                  </span>
                  {k.canEdit && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Edit ${k.name}`}
                      onClick={() => openDialog({ kind: "kid", kid: k })}
                    >
                      <Icon name="edit" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="empty">No kids yet.</p>
        )}
      </section>

      <BabyBuddyImport kids={kids.filter((k) => k.canEdit)} />

      <section className="settings-section">
        <h2 className="section-title">Backup</h2>
        <p className="subtle measure">
          Download every kid and measurement as JSON. The database itself lives in the container's <code>/data</code>{" "}
          volume.
        </p>
        <a className="button" href="/api/export" download>
          <Icon name="download" />
          Download backup
        </a>
        <RestoreBackup hasAccounts={hasAccounts} />
      </section>

      <section className="settings-section">
        <h2 className="section-title">Reference data</h2>
        <ul className="sources">
          {Object.values(SOURCES).map((s) => (
            <li key={s.label}>
              <span className="row-main">{s.label}</span>
              <span className="subtle">{s.citation}</span>
            </li>
          ))}
        </ul>
        <p className="subtle measure">
          Percentiles are for orientation. Talk to your paediatrician about how your kids are growing.
        </p>
      </section>
    </>
  );
}

function importSummary(r: BabyBuddyImportResult): string {
  const parts = [`Imported ${plural(r.entriesCreated, "new entry", "new entries")}`];
  if (r.kidsCreated) parts[0] += ` and ${plural(r.kidsCreated, "new kid", "new kids")}`;
  if (r.entriesUpdated) parts.push(`filled in ${plural(r.entriesUpdated, "existing entry", "existing entries")}`);
  if (r.valuesSkipped)
    parts.push(`skipped ${plural(r.valuesSkipped, "value", "values")} that were already there or invalid`);
  return `${parts.join(", ")}.`;
}

type Mapping = { target: "new" | number; sex: Sex | ""; dueDate: string; include: boolean };

function BabyBuddyImport({ kids }: { kids: Kid[] }) {
  const id = useId();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState<BabyBuddyPreview | null>(null);
  const [connectError, setConnectError] = useState<RequestError | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [unit, setUnit] = useState<"kg" | "g">("kg");
  const [mappings, setMappings] = useState<Record<number, Mapping>>({});
  const [result, setResult] = useState<BabyBuddyImportResult | null>(null);
  const run = useImportBabyBuddy();

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setConnectError(null);
    setResult(null);
    try {
      const p = await previewBabyBuddy(url, token);
      setPreview(p);
      setUnit(p.weightUnit);
      setMappings(
        Object.fromEntries(
          p.children.map((c) => {
            const match = kids.find((k) => k.name.toLowerCase() === c.name.split(" ")[0].toLowerCase());
            return [c.id, { target: match ? match.id : "new", sex: "", dueDate: "", include: true }];
          }),
        ),
      );
    } catch (err) {
      setConnectError(err instanceof RequestError ? err : new RequestError({ error: String(err) }));
      setPreview(null);
    } finally {
      setConnecting(false);
    }
  };

  const update = (childId: number, patch: Partial<Mapping>) =>
    setMappings({ ...mappings, [childId]: { ...mappings[childId], ...patch } });

  const chosen = preview?.children.filter((c) => mappings[c.id]?.include) ?? [];
  const missingSex = chosen.some((c) => mappings[c.id].target === "new" && !mappings[c.id].sex);

  const startImport = () => {
    if (!preview) return;
    const req: BabyBuddyImportRequest = {
      url,
      token,
      weightUnit: unit,
      children: chosen.map((c) => {
        const m = mappings[c.id];
        return m.target === "new"
          ? {
              babyBuddyId: c.id,
              create: {
                name: c.name.split(" ")[0] || c.name,
                sex: m.sex as Sex,
                birthDate: c.birthDate,
                dueDate: m.dueDate || null,
              },
            }
          : { babyBuddyId: c.id, kidId: m.target };
      }),
    };
    run.mutate(req, {
      onSuccess: (r) => {
        setResult(r);
        // Reconnect to import again: new kids then match by name instead of being created twice.
        setPreview(null);
      },
    });
  };

  return (
    <section className="settings-section" id="import">
      <h2 className="section-title">Import from Baby Buddy</h2>
      <p className="subtle measure">
        Copies weight, height and head circumference from a Baby Buddy server. Measurements on the same day are merged
        into one entry, tags become events, and values you already have are left alone, so running it again is safe.
      </p>

      <form className="form form-inline" onSubmit={connect} noValidate>
        <Field label="Baby Buddy address" htmlFor={`${id}-url`} error={connectError?.issues.url}>
          <input
            id={`${id}-url`}
            type="url"
            placeholder="https://babybuddy.example.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <Field
          label="API key"
          htmlFor={`${id}-token`}
          error={connectError?.issues.token}
          hint="In Baby Buddy: your user menu, then API key"
        >
          <input
            id={`${id}-token`}
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        <button type="submit" className="button" disabled={connecting}>
          {connecting ? "Connecting…" : "Connect"}
        </button>
      </form>
      {connectError && !Object.keys(connectError.issues).length && (
        <p className="form-error" role="alert">
          {connectError.message}
        </p>
      )}

      {result && (
        <p className="notice" role="status">
          {importSummary(result)}
        </p>
      )}

      {preview && !preview.children.length && <p className="empty">This Baby Buddy has no children.</p>}

      {preview && preview.children.length > 0 && (
        <div className="import-preview">
          <div className="control">
            <span className="control-label">Weight unit in Baby Buddy</span>
            <Segmented
              label="Weight unit"
              value={unit}
              onChange={setUnit}
              options={[
                { value: "kg", label: "kg" },
                { value: "g", label: "g" },
              ]}
            />
          </div>

          <ul className="rows">
            {preview.children.map((c) => {
              const m = mappings[c.id];
              return (
                <li key={c.id} className="import-row">
                  <label className="import-include">
                    <input
                      type="checkbox"
                      checked={m.include}
                      onChange={(e) => update(c.id, { include: e.target.checked })}
                    />
                    <span className="row-main">{c.name}</span>
                  </label>
                  <span className="subtle">
                    Born {formatDate(c.birthDate)}. {c.counts.weight} weights, {c.counts.length} heights,{" "}
                    {c.counts.head} head
                  </span>
                  {m.include && (
                    <div className="import-target">
                      <select
                        aria-label={`Import ${c.name} into`}
                        value={String(m.target)}
                        onChange={(e) =>
                          update(c.id, { target: e.target.value === "new" ? "new" : Number(e.target.value) })
                        }
                      >
                        <option value="new">Create a new kid</option>
                        {kids.map((k) => (
                          <option key={k.id} value={k.id}>
                            Add to {k.name}
                          </option>
                        ))}
                      </select>
                      {m.target === "new" && (
                        <>
                          <Segmented
                            label={`Sex of ${c.name}`}
                            value={m.sex as Sex}
                            onChange={(sex) => update(c.id, { sex })}
                            options={[
                              { value: "female", label: "Girl" },
                              { value: "male", label: "Boy" },
                            ]}
                          />
                          <label className="inline-field">
                            <span className="subtle">Due date</span>
                            <input
                              type="date"
                              value={m.dueDate}
                              onChange={(e) => update(c.id, { dueDate: e.target.value })}
                            />
                          </label>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {run.error && (
            <p className="form-error" role="alert">
              {run.error instanceof RequestError && Object.keys(run.error.issues).length
                ? Object.values(run.error.issues).join(" ")
                : run.error.message}
            </p>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={!chosen.length || missingSex || run.isPending}
            onClick={startImport}
          >
            {run.isPending ? "Importing…" : `Import ${chosen.length} ${chosen.length === 1 ? "child" : "children"}`}
          </button>
          {missingSex && (
            <p className="field-hint">Choose girl or boy for each new kid; Baby Buddy does not store it.</p>
          )}
        </div>
      )}
    </section>
  );
}
