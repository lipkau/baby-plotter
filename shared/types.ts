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
}

export type KidInput = Omit<Kid, "id" | "color"> & { color?: number };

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

export type AuthMode = "none" | "basic" | "oidc";

/** GET /api/me. In OIDC mode a missing session is a 401 instead. */
export interface Me {
  mode: AuthMode;
  user: { name: string; email: string | null } | null;
}

export interface ApiError {
  error: string;
  issues?: Array<{ path: string; message: string }>;
}
