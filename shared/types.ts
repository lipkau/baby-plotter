export type Sex = "male" | "female";

export type Metric = "weight" | "length" | "head";

export interface Kid {
  id: number;
  name: string;
  sex: Sex;
  /** ISO date, YYYY-MM-DD */
  birthDate: string;
  /** Expected date of delivery. Used to compute corrected age for preterm kids. */
  dueDate: string | null;
  /** Index into the kid colour palette. */
  color: number;
  owners: Owner[];
  /** Whether the signed-in user may change this kid, its owners and its measurements. */
  canEdit: boolean;
}

export interface Owner {
  id: number;
  name: string;
}

export type KidInput = Omit<Kid, "id" | "color" | "owners" | "canEdit"> & { color?: number };

/** Leaving out ownerIds keeps the current owners. */
export type KidUpdate = KidInput & { ownerIds?: number[] };

export interface Entry {
  id: number;
  kidId: number;
  date: string;
  /** Free-text tag such as "U3". */
  event: string | null;
  weightKg: number | null;
  lengthCm: number | null;
  headCm: number | null;
  note: string | null;
}

export type EntryInput = Omit<Entry, "id">;

export interface BabyBuddyChild {
  id: number;
  name: string;
  birthDate: string;
  counts: Record<Metric, number>;
}

export interface BabyBuddyPreview {
  /** Guessed from the size of the values; Baby Buddy stores no units. */
  weightUnit: "kg" | "g";
  children: BabyBuddyChild[];
}

export interface BabyBuddyImportRequest {
  url: string;
  token: string;
  /** Baby Buddy stores numbers without units. */
  weightUnit: "kg" | "g";
  children: Array<{ babyBuddyId: number; kidId: number } | { babyBuddyId: number; create: KidInput }>;
}

export interface BabyBuddyImportResult {
  kidsCreated: number;
  entriesCreated: number;
  entriesUpdated: number;
  valuesSkipped: number;
}

export type BackupKid = KidInput & { id: number; color: number };

/** What GET /api/export returns and the restore reads. */
export interface Backup {
  version: 1;
  exportedAt: string;
  kids: BackupKid[];
  /** kidId refers to the ids in this file, not to those in the database. */
  entries: EntryInput[];
}

/** The whole backup, so that kids are matched as in the preview, and which of its kids to restore. */
export interface RestoreRequest extends Backup {
  /** Leave it out to restore all. */
  kidIds?: number[];
}

/** What restoring one kid of a backup would do. */
export interface BackupKidPlan {
  backupId: number;
  isNew: boolean;
  canEdit: boolean;
  entriesToAdd: number;
  /** Measurements that stay out because that day now holds different ones. */
  conflicts: number;
}

export interface RestoreResult {
  kidsCreated: number;
  entriesCreated: number;
  conflicts: number;
}

export type AuthMode = "none" | "basic" | "oidc";

/** GET /api/me. In OIDC mode a missing session is a 401 instead. */
export interface Me {
  mode: AuthMode;
  user: { id: number; name: string; email: string | null } | null;
}

export interface ApiError {
  error: string;
  issues?: Array<{ path: string; message: string }>;
}
