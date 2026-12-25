import { expect, it } from "vitest";
import { migrate, openDb } from "../server/db.ts";

it("adds ownership to an existing database without losing kids or measurements", () => {
  const db = openDb(":memory:");
  // Back to the schema before ownership, with data in it.
  db.exec(`
    DROP TABLE kid_owners;
    DROP TABLE users;
    ALTER TABLE sessions DROP COLUMN group_names;
    ALTER TABLE sessions DROP COLUMN refresh_token;
    ALTER TABLE sessions DROP COLUMN checked_at;
    PRAGMA user_version = 2;
    INSERT INTO kids (name, sex, birth_date) VALUES ('Mia', 'female', '2026-03-01');
    INSERT INTO entries (kid_id, date, weight_kg) VALUES (1, '2026-03-02', 3.4);
    INSERT INTO sessions (id, sub, name, created_at, expires_at) VALUES
      ('a', 'parent', 'New name', '2026-11-02', 1),
      ('b', 'parent', 'Old name', '2026-11-01', 1),
      ('c', 'cousin', 'Cousin', '2026-11-01', 1);
  `);

  migrate(db);

  const all = (sql: string) =>
    db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  expect(all("SELECT name FROM kids")).toEqual([{ name: "Mia" }]);
  expect(all("SELECT weight_kg FROM entries")).toEqual([{ weight_kg: 3.4 }]);
  expect(all("SELECT * FROM kid_owners")).toEqual([]);
  expect(all("SELECT sub, name FROM users ORDER BY sub")).toEqual([
    { sub: "cousin", name: "Cousin" },
    { sub: "parent", name: "New name" },
  ]);
  // Sessions from before have no groups, so everyone signs in again.
  expect(all("SELECT * FROM sessions")).toEqual([]);
  db.close();
});
