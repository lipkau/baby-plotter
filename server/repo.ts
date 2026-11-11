import type { Entry, EntryInput, Kid, KidInput } from "../shared/types.ts";
import type { Db } from "./db.ts";

export const PALETTE_SIZE = 8;

interface KidRow {
  id: number;
  name: string;
  sex: Kid["sex"];
  birth_date: string;
  due_date: string | null;
  color: number;
}

interface EntryRow {
  id: number;
  kid_id: number;
  date: string;
  event: string | null;
  weight_kg: number | null;
  length_cm: number | null;
  head_cm: number | null;
  note: string | null;
}

const toKid = (r: KidRow): Kid => ({
  id: r.id,
  name: r.name,
  sex: r.sex,
  birthDate: r.birth_date,
  dueDate: r.due_date,
  color: r.color,
});

const toEntry = (r: EntryRow): Entry => ({
  id: r.id,
  kidId: r.kid_id,
  date: r.date,
  event: r.event,
  weightKg: r.weight_kg,
  lengthCm: r.length_cm,
  headCm: r.head_cm,
  note: r.note,
});

export function createRepo(db: Db) {
  const q = {
    listKids: db.prepare("SELECT * FROM kids ORDER BY birth_date, id"),
    getKid: db.prepare("SELECT * FROM kids WHERE id = ?"),
    insertKid: db.prepare(
      "INSERT INTO kids (name, sex, birth_date, due_date, color) VALUES (?, ?, ?, ?, ?) RETURNING *",
    ),
    updateKid: db.prepare(
      "UPDATE kids SET name = ?, sex = ?, birth_date = ?, due_date = ?, color = ? WHERE id = ? RETURNING *",
    ),
    deleteKid: db.prepare("DELETE FROM kids WHERE id = ?"),
    usedColors: db.prepare("SELECT color FROM kids"),
    earliestEntry: db.prepare("SELECT MIN(date) AS date FROM entries WHERE kid_id = ?"),
    listEntries: db.prepare("SELECT * FROM entries ORDER BY date, id"),
    listKidEntries: db.prepare("SELECT * FROM entries WHERE kid_id = ? ORDER BY date, id"),
    getEntry: db.prepare("SELECT * FROM entries WHERE id = ?"),
    findEntry: db.prepare(
      "SELECT * FROM entries WHERE kid_id = ? AND date = ? ORDER BY id LIMIT 1",
    ),
    insertEntry: db.prepare(
      `INSERT INTO entries (kid_id, date, event, weight_kg, length_cm, head_cm, note)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    ),
    updateEntry: db.prepare(
      `UPDATE entries SET kid_id = ?, date = ?, event = ?, weight_kg = ?, length_cm = ?, head_cm = ?, note = ?
       WHERE id = ? RETURNING *`,
    ),
    deleteEntry: db.prepare("DELETE FROM entries WHERE id = ?"),
  };

  const nextColor = (): number => {
    const used = new Set((q.usedColors.all() as Array<{ color: number }>).map((r) => r.color));
    for (let i = 0; i < PALETTE_SIZE; i++) if (!used.has(i)) return i;
    return used.size % PALETTE_SIZE;
  };

  const entryParams = (e: EntryInput) =>
    [e.kidId, e.date, e.event, e.weightKg, e.lengthCm, e.headCm, e.note] as const;

  return {
    listKids: () => (q.listKids.all() as unknown as KidRow[]).map(toKid),
    getKid: (id: number) => {
      const row = q.getKid.get(id) as KidRow | undefined;
      return row ? toKid(row) : null;
    },
    createKid: (k: KidInput) =>
      toKid(q.insertKid.get(k.name, k.sex, k.birthDate, k.dueDate, k.color ?? nextColor()) as unknown as KidRow),
    updateKid: (id: number, k: KidInput) => {
      const current = q.getKid.get(id) as KidRow | undefined;
      if (!current) return null;
      const row = q.updateKid.get(k.name, k.sex, k.birthDate, k.dueDate, k.color ?? current.color, id);
      return toKid(row as unknown as KidRow);
    },
    deleteKid: (id: number) => q.deleteKid.run(id).changes > 0,
    earliestEntryDate: (kidId: number) =>
      (q.earliestEntry.get(kidId) as { date: string | null }).date,

    listEntries: (kidId?: number) =>
      ((kidId === undefined ? q.listEntries.all() : q.listKidEntries.all(kidId)) as unknown as EntryRow[]).map(
        toEntry,
      ),
    getEntry: (id: number) => {
      const row = q.getEntry.get(id) as EntryRow | undefined;
      return row ? toEntry(row) : null;
    },
    findEntryOn: (kidId: number, date: string) => {
      const row = q.findEntry.get(kidId, date) as EntryRow | undefined;
      return row ? toEntry(row) : null;
    },
    createEntry: (e: EntryInput) => toEntry(q.insertEntry.get(...entryParams(e)) as unknown as EntryRow),
    updateEntry: (id: number, e: EntryInput) => {
      const row = q.updateEntry.get(...entryParams(e), id) as EntryRow | undefined;
      return row ? toEntry(row) : null;
    },
    deleteEntry: (id: number) => q.deleteEntry.run(id).changes > 0,
  };
}

export type Repo = ReturnType<typeof createRepo>;
