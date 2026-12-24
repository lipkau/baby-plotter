import { useState } from "react";
import type { BackupKidPlan, RestoreResult } from "../../../shared/types.ts";
import { RequestError, usePreviewBackup, useRestoreBackup } from "../api.ts";
import { formatDate } from "../lib/age.ts";
import { plural } from "../lib/format.ts";
import { Icon } from "./ui.tsx";

const measurements = (n: number) => plural(n, "measurement", "measurements");

const hasWork = (p: BackupKidPlan) => p.canEdit && (p.isNew || p.entriesToAdd > 0);

function describe(p: BackupKidPlan): string {
  if (!p.canEdit) return "You can't edit this kid, so nothing is added.";
  if (p.isNew) return `New kid with ${measurements(p.entriesToAdd)}.`;
  const adds = p.entriesToAdd ? `Adds ${measurements(p.entriesToAdd)}.` : "Nothing to add.";
  return p.conflicts ? `${adds} Leaves out ${conflicting(p.conflicts)}` : adds;
}

const conflicting = (n: number) => `${measurements(n)} because you now have different values on that day.`;

function summary(r: RestoreResult): string {
  const kids = r.kidsCreated ? `${plural(r.kidsCreated, "new kid", "new kids")} and ` : "";
  const added = `Added ${kids}${measurements(r.entriesCreated)}.`;
  return r.conflicts ? `${added} Left out ${conflicting(r.conflicts)}` : added;
}

/** Names the first problem and where in the file it is. */
function errorText(error: Error): string {
  const [issue] = error instanceof RequestError ? Object.entries(error.issues) : [];
  if (!issue) return error.message;
  const [path, message] = issue;
  return `Nothing was restored. ${message}${path ? ` (${path})` : ""}.`;
}

export function RestoreBackup({ hasAccounts }: { hasAccounts: boolean }) {
  const preview = usePreviewBackup();
  const restore = useRestoreBackup();
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(new Set());

  const choose = (file: File) => {
    setExcluded(new Set());
    restore.reset();
    preview.mutate(file);
  };

  const toggle = (id: number) => {
    const next = new Set(excluded);
    if (!next.delete(id)) next.add(id);
    setExcluded(next);
  };

  const chosen = preview.data?.plans.filter((p) => hasWork(p) && !excluded.has(p.backupId)) ?? [];

  const start = () => {
    if (!preview.data) return;
    const { backup } = preview.data;
    const ids = new Set(chosen.map((p) => p.backupId));
    restore.mutate(
      {
        ...backup,
        kids: backup.kids.filter((k) => ids.has(k.id)),
        entries: backup.entries.filter((e) => ids.has(e.kidId)),
      },
      { onSuccess: () => preview.reset() },
    );
  };

  const error = restore.error ?? preview.error;
  const busy = preview.isPending || restore.isPending;

  return (
    <>
      <h3 className="control-label">Restore a backup</h3>
      <p className="subtle measure">
        Adds kids and measurements that are missing here. Nothing you have now is changed or deleted, and you see what
        would be added first.
      </p>
      <label className="button">
        <input
          type="file"
          className="sr-only"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Otherwise choosing the same file again would not fire a change event.
            e.target.value = "";
            if (file) choose(file);
          }}
        />
        {preview.isPending ? "Reading…" : "Choose backup file"}
      </label>

      {error && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {restore.data && (
        <p className="notice" role="status">
          <Icon name="check" /> {summary(restore.data)}
        </p>
      )}

      {preview.data && (
        <div className="import-preview">
          <p className="subtle">Backup from {formatDate(preview.data.backup.exportedAt.slice(0, 10))}</p>
          {preview.data.plans.length ? (
            <ul className="rows">
              {preview.data.plans.map((p, i) => {
                const kid = preview.data.backup.kids[i];
                return (
                  <li key={p.backupId} className="import-row">
                    <label className="import-include">
                      <input
                        type="checkbox"
                        checked={hasWork(p) && !excluded.has(p.backupId)}
                        disabled={!hasWork(p) || busy}
                        onChange={() => toggle(p.backupId)}
                      />
                      <span className="row-main">{kid.name}</span>
                    </label>
                    <span className="subtle">
                      Born {formatDate(kid.birthDate)}. {describe(p)}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty">This backup has no kids.</p>
          )}
          {hasAccounts && chosen.some((p) => p.isNew) && (
            <p className="field-hint">You become the owner of new kids. Add other owners under Edit.</p>
          )}
          <div className="form-actions">
            <button type="button" className="button button-primary" disabled={!chosen.length || busy} onClick={start}>
              {restore.isPending ? "Restoring…" : `Restore ${plural(chosen.length, "kid", "kids")}`}
            </button>
            <button type="button" className="button button-quiet" disabled={busy} onClick={() => preview.reset()}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
