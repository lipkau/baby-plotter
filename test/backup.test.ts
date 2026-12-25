import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Viewer } from "../server/access.ts";
import { createApp } from "../server/app.ts";
import { restoreBackup } from "../server/backup.ts";
import { type Db, openDb } from "../server/db.ts";
import { createRepo, type Repo } from "../server/repo.ts";
import type { Backup } from "../shared/types.ts";

let db: Db;
let repo: Repo;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDb(":memory:");
  repo = createRepo(db);
  app = createApp({ db });
});
afterEach(() => db.close());

const mia = { name: "Mia", sex: "female", birthDate: "2026-03-01", dueDate: "2026-04-19", color: 3 } as const;
const lea = { ...mia, name: "Lea", color: 5 } as const;
const entry = (kidId: number, date: string, weightKg: number) => ({
  kidId,
  date,
  event: null,
  weightKg,
  lengthCm: null,
  headCm: null,
  note: null,
});

const post = (path: string, body: unknown) =>
  app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const exported = async () => (await (await app.request("/api/export")).json()) as Backup;
const restore = async (backup: unknown) => (await post("/api/import/backup", backup)).json();
const preview = async (backup: unknown) => (await post("/api/import/backup/preview", backup)).json();

/** Two kids, with two identical measurements on one day. */
function seed() {
  repo.createKid(mia, null);
  repo.createKid(lea, null);
  repo.createEntry({ ...entry(1, "2026-03-02", 1.9), event: "U2", lengthCm: 44.5, headCm: 31, note: "calm" });
  repo.createEntry(entry(2, "2026-03-02", 2.1));
  repo.createEntry(entry(2, "2026-03-02", 2.1));
}

describe("restoring a backup", () => {
  it("rebuilds everything the export held in an empty database", async () => {
    seed();
    const backup = await exported();
    db.exec("DELETE FROM kids");
    // Takes the id of the first kid, so the restored ones get other ids than in the file.
    repo.createKid({ ...mia, name: "Noah", color: 0 }, null);

    expect(await restore(backup)).toEqual({ kidsCreated: 2, entriesCreated: 3, conflicts: 0 });
    const [noah, ...kids] = repo.listKids();
    expect(repo.listEntries(noah.id)).toEqual([]);
    expect(kids).toMatchObject([mia, lea]);
    expect(repo.listEntries(kids[0].id)).toMatchObject([
      { date: "2026-03-02", event: "U2", weightKg: 1.9, lengthCm: 44.5, headCm: 31, note: "calm" },
    ]);
    expect(repo.listEntries(kids[1].id)).toHaveLength(2);
  });

  it("adds nothing when everything is still there", async () => {
    seed();
    const before = await exported();
    expect(await restore(before)).toEqual({ kidsCreated: 0, entriesCreated: 0, conflicts: 0 });
    expect((await exported()).entries).toEqual(before.entries);
  });

  it("brings back deleted measurements and leaves newer and corrected ones alone", async () => {
    repo.createKid(mia, null);
    for (const [date, kg] of [
      ["2026-03-02", 1.9],
      ["2026-03-09", 2.1],
      ["2026-03-16", 23],
    ] as const) {
      repo.createEntry(entry(1, date, kg));
    }
    const backup = await exported();
    repo.deleteEntry(2);
    repo.updateEntry(3, entry(1, "2026-03-16", 2.3));
    repo.createEntry(entry(1, "2026-03-23", 2.5));
    const plan = [{ backupId: 1, isNew: false, canEdit: true, entriesToAdd: 1, conflicts: 1 }];
    expect(await preview(backup)).toEqual(plan);
    expect(repo.listEntries()).toHaveLength(3);

    expect(await restore(backup)).toEqual({ kidsCreated: 0, entriesCreated: 1, conflicts: 1 });
    expect(repo.listEntries().map((e) => e.weightKg)).toEqual([1.9, 2.1, 2.3, 2.5]);
  });

  it("gives a restored kid a free colour when its own is taken", async () => {
    seed();
    const backup = await exported();
    db.exec("DELETE FROM kids");
    repo.createKid({ ...mia, name: "Noah" }, null);
    await restore(backup);
    expect(new Set(repo.listKids().map((k) => k.color)).size).toBe(3);
  });

  it("keeps two records of the same kid apart, also when only one is chosen or left", async () => {
    repo.createKid(mia, null);
    repo.createKid(mia, null);
    repo.createEntry(entry(1, "2026-03-02", 1.9));
    repo.createEntry(entry(2, "2026-03-03", 2));
    const backup = await exported();

    repo.deleteEntry(2);
    expect(await restore({ ...backup, kidIds: [2] })).toEqual({ kidsCreated: 0, entriesCreated: 1, conflicts: 0 });
    expect(repo.listEntries()).toMatchObject(backup.entries);

    repo.deleteKid(1);
    expect(await preview(backup)).toMatchObject([
      { backupId: 1, isNew: true, entriesToAdd: 1 },
      { backupId: 2, isNew: false, entriesToAdd: 0 },
    ]);
  });

  it("restores only the chosen kids", async () => {
    seed();
    const backup = await exported();
    db.exec("DELETE FROM kids");
    expect(await restore({ ...backup, kidIds: [2] })).toEqual({ kidsCreated: 1, entriesCreated: 2, conflicts: 0 });
    expect(repo.listKids()).toMatchObject([lea]);
  });

  it("accepts a backup larger than the limit for other requests", async () => {
    repo.createKid(mia, null);
    const entries = Array.from({ length: 2500 }, () => ({ ...entry(1, "2026-03-02", 1.9), note: "x".repeat(500) }));
    const backup = { ...(await exported()), entries };
    expect(JSON.stringify(backup).length).toBeGreaterThan(1024 * 1024);
    expect(await restore(backup)).toMatchObject({ entriesCreated: 2500 });
  });
});

describe("a backup that can't be restored", () => {
  it.each<[string, (b: Backup) => unknown, string, RegExp]>([
    ["some other JSON file", () => [], "", /not a Baby Plotter backup/],
    ["a file without a version", () => ({}), "version", /not a Baby Plotter backup/],
    ["a newer format", (b) => ({ ...b, version: 2 }), "version", /different version/],
    [
      "a bad value",
      (b) => ({ ...b, entries: [b.entries[0], entry(2, "2026-03-02", 900)] }),
      "entries.1.weightKg",
      /kg/,
    ],
    ["an unknown kid", (b) => ({ ...b, entries: [entry(9, "2026-03-02", 2)] }), "entries.0.kidId", /not in the backup/],
    ["a date before birth", (b) => ({ ...b, entries: [entry(1, "2026-02-01", 2)] }), "entries.0.date", /birth date/],
    ["a repeated kid id", (b) => ({ ...b, kids: [b.kids[0], b.kids[0]], entries: [] }), "kids", /same id/],
  ])("%s is refused and changes nothing", async (_, damage, path, message) => {
    seed();
    const backup = damage(await exported());
    db.exec("DELETE FROM kids");
    for (const url of ["/api/import/backup/preview", "/api/import/backup"]) {
      const res = await post(url, backup);
      expect(res.status).toBe(422);
      expect((await res.json()).issues[0]).toEqual({ path, message: expect.stringMatching(message) });
    }
    expect(repo.listKids()).toEqual([]);
  });

  it("is undone completely when writing fails halfway", async () => {
    seed();
    const backup = await exported();
    db.exec("DELETE FROM kids");
    db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON entries WHEN NEW.weight_kg = 2.1
             BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    expect(() => restoreBackup(db, repo, backup, { userId: null, canEditAll: true })).toThrow("disk full");
    expect(repo.listKids()).toEqual([]);
    expect(repo.listEntries()).toEqual([]);
  });
});

describe("with user accounts", () => {
  const parent: Viewer = { userId: 1, canEditAll: false };
  beforeEach(() => db.exec("INSERT INTO users (sub, name) VALUES ('a', 'Parent'), ('b', 'Aunt')"));

  it("makes whoever restores a kid its owner, whatever the file says", async () => {
    repo.createKid(mia, 2);
    const backup = await exported();
    repo.deleteKid(1);
    restoreBackup(db, repo, backup, parent);
    expect(repo.listKids()[0].owners).toEqual([{ id: 1, name: "Parent" }]);
  });

  it("refuses to add to someone else's kid, and then restores no other kid either", async () => {
    seed();
    const backup = await exported();
    db.exec("DELETE FROM kids");
    repo.createKid(lea, 2);
    expect(() => restoreBackup(db, repo, backup, parent)).toThrow("Only Lea's owners can change this");
    expect(repo.listKids().map((k) => k.name)).toEqual(["Lea"]);
    expect(repo.listEntries()).toEqual([]);
  });
});
