import type {
  BabyBuddyChild,
  BabyBuddyImportRequest,
  BabyBuddyImportResult,
  EntryInput,
  Metric,
} from "../shared/types.ts";
import { requireEdit, type Viewer } from "./access.ts";
import { type Db, transaction } from "./db.ts";
import type { Repo, StoredKid } from "./repo.ts";
import { entrySchema } from "./schemas.ts";

export class BabyBuddyError extends Error {}

interface BbChild {
  id: number;
  first_name: string;
  last_name: string;
  birth_date: string;
}

interface BbMeasurement {
  child: number;
  date: string;
  notes?: string | null;
  tags?: string[];
  weight?: number;
  height?: number;
  head_circumference?: number;
}

const ENDPOINTS: Record<Metric, { path: string; field: keyof BbMeasurement }> = {
  weight: { path: "api/weight/", field: "weight" },
  length: { path: "api/height/", field: "height" },
  head: { path: "api/head-circumference/", field: "head_circumference" },
};

function baseUrl(url: string): URL {
  const base = new URL(url);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  base.search = "";
  base.hash = "";
  return base;
}

async function fetchAll<T>(base: URL, path: string, token: string): Promise<T[]> {
  const results: T[] = [];
  let url: URL | null = new URL(path, base);
  url.searchParams.set("limit", "500");
  while (url) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Token ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new BabyBuddyError(`Could not reach Baby Buddy at ${base.origin}: ${reason}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new BabyBuddyError("Baby Buddy rejected the API key. Copy it again from your Baby Buddy user settings.");
    }
    if (!res.ok) throw new BabyBuddyError(`Baby Buddy answered ${res.status} for ${url.pathname}`);
    const body = (await res.json().catch(() => null)) as { results?: T[]; next?: string | null } | T[] | null;
    if (Array.isArray(body)) return body;
    if (!body || !Array.isArray(body.results)) {
      throw new BabyBuddyError(`${url.pathname} did not return Baby Buddy data. Check the address.`);
    }
    results.push(...body.results);
    // Follow pagination on the configured origin only, so the API key never leaves it
    // (this also fixes proxies that report http:// links for an https:// site).
    url = body.next ? new URL(new URL(body.next).pathname + new URL(body.next).search, base.origin) : null;
  }
  return results;
}

async function fetchEverything(url: string, token: string) {
  const base = baseUrl(url);
  const [children, weight, length, head] = await Promise.all([
    fetchAll<BbChild>(base, "api/children/", token),
    fetchAll<BbMeasurement>(base, ENDPOINTS.weight.path, token),
    fetchAll<BbMeasurement>(base, ENDPOINTS.length.path, token),
    fetchAll<BbMeasurement>(base, ENDPOINTS.head.path, token),
  ]);
  return { children, measurements: { weight, length, head } as Record<Metric, BbMeasurement[]> };
}

const childName = (c: BbChild) => [c.first_name, c.last_name].filter(Boolean).join(" ").trim();

/** Baby Buddy has no units; a median above 250 can only be grams. */
function guessWeightUnit(weights: BbMeasurement[]): "kg" | "g" {
  const values = weights
    .map((w) => Number(w.weight))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  if (!values.length) return "kg";
  return values[Math.floor(values.length / 2)] > 250 ? "g" : "kg";
}

export async function previewBabyBuddy(url: string, token: string) {
  const { children, measurements } = await fetchEverything(url, token);
  const count = (metric: Metric, child: number) => measurements[metric].filter((m) => m.child === child).length;
  return {
    weightUnit: guessWeightUnit(measurements.weight),
    children: children.map(
      (c): BabyBuddyChild => ({
        id: c.id,
        name: childName(c),
        birthDate: c.birth_date,
        counts: { weight: count("weight", c.id), length: count("length", c.id), head: count("head", c.id) },
      }),
    ),
  };
}

const FIELD = { weight: "weightKg", length: "lengthCm", head: "headCm" } as const;

export async function importBabyBuddy(
  db: Db,
  repo: Repo,
  req: BabyBuddyImportRequest,
  viewer: Viewer,
): Promise<BabyBuddyImportResult> {
  const { children, measurements } = await fetchEverything(req.url, req.token);
  const known = new Set(children.map((c) => c.id));
  const missing = req.children.find((c) => !known.has(c.babyBuddyId));
  if (missing) throw new BabyBuddyError(`Baby Buddy has no child with id ${missing.babyBuddyId}`);

  return transaction(db, () => {
    const result: BabyBuddyImportResult = { kidsCreated: 0, entriesCreated: 0, entriesUpdated: 0, valuesSkipped: 0 };
    const createdIds = new Set<number>();
    for (const mapping of req.children) {
      let kid: StoredKid;
      if ("create" in mapping) {
        kid = repo.createKid(mapping.create, viewer.userId);
        result.kidsCreated++;
      } else {
        const existing = repo.getKid(mapping.kidId);
        if (!existing) throw new BabyBuddyError(`Kid ${mapping.kidId} does not exist`);
        requireEdit(viewer, existing);
        kid = existing;
      }
      const { id: kidId, birthDate } = kid;

      for (const metric of Object.keys(ENDPOINTS) as Metric[]) {
        const field = FIELD[metric];
        for (const m of measurements[metric].filter((x) => x.child === mapping.babyBuddyId)) {
          let value = Number(m[ENDPOINTS[metric].field]);
          if (metric === "weight" && req.weightUnit === "g") value /= 1000;
          // A day can hold several entries, and any of them may already have this value.
          const sameDay = repo.listEntriesOn(kidId, m.date);
          if (sameDay.some((e) => e[field] !== null)) {
            result.valuesSkipped++;
            continue;
          }
          const existing = sameDay.at(0);
          const merged: EntryInput = existing
            ? { ...existing }
            : { kidId, date: m.date, event: null, weightKg: null, lengthCm: null, headCm: null, note: null };
          merged[field] = Math.round(value * 1000) / 1000;
          // Shorten to the entry limits rather than lose the measurement over a long tag or note.
          merged.event ??= m.tags?.[0]?.trim().slice(0, 40) || null;
          merged.note ??= m.notes?.trim().slice(0, 500) || null;

          const parsed = entrySchema.safeParse(merged);
          if (!parsed.success || m.date < birthDate) {
            result.valuesSkipped++;
            continue;
          }
          if (existing) {
            repo.updateEntry(existing.id, parsed.data);
            if (!createdIds.has(existing.id)) result.entriesUpdated++;
          } else {
            createdIds.add(repo.createEntry(parsed.data).id);
            result.entriesCreated++;
          }
        }
      }
    }
    return result;
  });
}
