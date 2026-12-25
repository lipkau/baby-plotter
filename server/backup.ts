import type { Backup, BackupKid, BackupKidPlan, EntryInput, RestoreRequest, RestoreResult } from "../shared/types.ts";
import { canEdit, requireEdit, type Viewer } from "./access.ts";
import { type Db, transaction } from "./db.ts";
import { PALETTE_SIZE, type Repo, type StoredKid } from "./repo.ts";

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

function groupBy<K, T>(items: T[], key: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const kidKey = (k: BackupKid | StoredKid) => JSON.stringify([k.birthDate, k.name.toLowerCase()]);

/** Finds the current kid for each kid of the backup, by the backup's ids. */
function matchKids(saved: BackupKid[], current: StoredKid[]) {
  // Not by id alone: another install numbers its kids differently, and SQLite reuses the ids of deleted kids.
  const unclaimed = groupBy(current, kidKey);
  const matches = new Map<number, StoredKid>();
  // Two parents may each have recorded the same kid. The id then tells the two records apart.
  for (const sameId of [true, false]) {
    for (const kid of saved) {
      const candidates = unclaimed.get(kidKey(kid));
      if (!candidates || matches.has(kid.id)) continue;
      const index = candidates.findIndex((k) => !sameId || k.id === kid.id);
      if (index >= 0) matches.set(kid.id, candidates.splice(index, 1)[0]);
    }
  }
  return matches;
}

function planRestore(repo: Repo, backup: Backup): KidPlan[] {
  const matches = matchKids(backup.kids, repo.listKids());
  const entries = groupBy(backup.entries, (e) => e.kidId);
  return backup.kids.map((kid) => {
    const existing = matches.get(kid.id) ?? null;
    return {
      kid,
      existing,
      ...compareEntries(entries.get(kid.id) ?? [], existing ? repo.listEntries(existing.id) : []),
    };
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
export function restoreBackup(db: Db, repo: Repo, backup: RestoreRequest, viewer: Viewer): RestoreResult {
  const chosen = new Set(backup.kidIds ?? backup.kids.map((k) => k.id));
  return transaction(db, () => {
    const usedColors = new Set(repo.listKids().map((k) => k.color));
    const result: RestoreResult = { kidsCreated: 0, entriesCreated: 0, conflicts: 0 };
    for (const { kid, existing, toAdd, conflicts } of planRestore(repo, backup)) {
      if (!chosen.has(kid.id)) continue;
      let target = existing;
      if (target) {
        requireEdit(viewer, target);
      } else {
        const pickFree = usedColors.has(kid.color) && usedColors.size < PALETTE_SIZE;
        target = repo.createKid({ ...kid, color: pickFree ? undefined : kid.color }, viewer.userId);
        usedColors.add(target.color);
        result.kidsCreated++;
      }
      for (const entry of toAdd) repo.createEntry({ ...entry, kidId: target.id });
      result.entriesCreated += toAdd.length;
      result.conflicts += conflicts;
    }
    return result;
  });
}
