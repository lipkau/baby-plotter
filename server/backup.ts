import type { Backup, BackupKid, BackupKidPlan, EntryInput, RestoreResult } from "../shared/types.ts";
import { canEdit, requireEdit, type Viewer } from "./access.ts";
import { type Db, transaction } from "./db.ts";
import type { Repo, StoredKid } from "./repo.ts";

interface KidPlan {
  kid: BackupKid;
  /** The kid the measurements go to; null creates one. */
  existing: StoredKid | null;
  toAdd: EntryInput[];
  /** Measurements left out because their day now holds something else. */
  conflicts: number;
}

export function exportBackup(repo: Repo): Backup {
  return { version: 1, exportedAt: new Date().toISOString(), kids: repo.listKids(), entries: repo.listEntries() };
}

const entryKey = (e: EntryInput) => JSON.stringify([e.date, e.event, e.weightKg, e.lengthCm, e.headCm, e.note]);

/** Splits the backup's measurements of one kid by what the kid already has. */
function compareEntries(saved: EntryInput[], current: EntryInput[]) {
  // Counted, not a set: a day can hold two identical measurements, and both have to come back.
  const unmatched = new Map<string, { date: string; count: number }>();
  for (const e of current) {
    const key = entryKey(e);
    unmatched.set(key, { date: e.date, count: (unmatched.get(key)?.count ?? 0) + 1 });
  }
  const missing = saved.filter((e) => {
    const match = unmatched.get(entryKey(e));
    if (!match?.count) return true;
    match.count--;
    return false;
  });
  // A day that holds something the backup doesn't was probably edited since. Adding the old version
  // would leave both on the chart, so the current one wins.
  const changedDays = new Set([...unmatched.values()].filter((u) => u.count > 0).map((u) => u.date));
  const toAdd = missing.filter((e) => !changedDays.has(e.date));
  return { toAdd, conflicts: missing.length - toAdd.length };
}

function planRestore(repo: Repo, backup: Backup): KidPlan[] {
  const unclaimed = repo.listKids();
  return backup.kids.map((kid) => {
    // Not by id: another install numbers its kids differently, and SQLite reuses the ids of deleted kids.
    const index = unclaimed.findIndex(
      (k) => k.birthDate === kid.birthDate && k.name.toLowerCase() === kid.name.toLowerCase(),
    );
    const existing = index < 0 ? null : unclaimed.splice(index, 1)[0];
    const saved = backup.entries.filter((e) => e.kidId === kid.id);
    return { kid, existing, ...compareEntries(saved, existing ? repo.listEntries(existing.id) : []) };
  });
}

export const previewRestore = (repo: Repo, backup: Backup, viewer: Viewer): BackupKidPlan[] =>
  planRestore(repo, backup).map(({ kid, existing, toAdd, conflicts }) => ({
    backupId: kid.id,
    isNew: !existing,
    canEdit: !existing || canEdit(viewer, existing),
    entriesToAdd: toAdd.length,
    conflicts,
  }));

/** Adds what the backup has and the database lacks. It never changes or deletes a record. */
export function restoreBackup(db: Db, repo: Repo, backup: Backup, viewer: Viewer): RestoreResult {
  return transaction(db, () => {
    const result: RestoreResult = { kidsCreated: 0, entriesCreated: 0, conflicts: 0 };
    for (const { kid, existing, toAdd, conflicts } of planRestore(repo, backup)) {
      if (existing) requireEdit(viewer, existing);
      const colorTaken = !existing && repo.listKids().some((k) => k.color === kid.color);
      const target = existing ?? repo.createKid({ ...kid, color: colorTaken ? undefined : kid.color }, viewer.userId);
      if (!existing) result.kidsCreated++;
      for (const entry of toAdd) repo.createEntry({ ...entry, kidId: target.id });
      result.entriesCreated += toAdd.length;
      result.conflicts += conflicts;
    }
    return result;
  });
}
