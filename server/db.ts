import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = [
  `CREATE TABLE kids (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     sex TEXT NOT NULL CHECK (sex IN ('male', 'female')),
     birth_date TEXT NOT NULL,
     due_date TEXT,
     color INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
   );
   CREATE TABLE entries (
     id INTEGER PRIMARY KEY,
     kid_id INTEGER NOT NULL REFERENCES kids(id) ON DELETE CASCADE,
     date TEXT NOT NULL,
     event TEXT,
     weight_kg REAL,
     length_cm REAL,
     head_cm REAL,
     note TEXT,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
     CHECK (weight_kg IS NOT NULL OR length_cm IS NOT NULL OR head_cm IS NOT NULL)
   );
   CREATE INDEX entries_kid_date ON entries (kid_id, date);`,
  // Sessions for OIDC sign-in. The id is a SHA-256 of the cookie value, so a copy of the
  // database does not contain usable session tokens.
  `CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     name TEXT NOT NULL,
     email TEXT,
     id_token TEXT,
     created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
     expires_at INTEGER NOT NULL
   );
   CREATE INDEX sessions_expires ON sessions (expires_at);`,
  // Users come from their old sessions, so they can be made owners before they sign in again.
  // The sessions themselves have no groups, so they end here: otherwise an admin would not be
  // recognised until their session ran out.
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     sub TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL
   );
   CREATE TABLE kid_owners (
     kid_id INTEGER NOT NULL REFERENCES kids(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id),
     PRIMARY KEY (kid_id, user_id)
   ) WITHOUT ROWID;
   INSERT INTO users (sub, name)
     SELECT sub, name FROM (SELECT sub, name, MAX(created_at) FROM sessions GROUP BY sub);
   DELETE FROM sessions;
   ALTER TABLE sessions ADD COLUMN group_names TEXT NOT NULL DEFAULT '[]';`,
  // The refresh token is encrypted with a key that only the browser's cookie yields, so a copy of
  // the database still contains nothing usable. checked_at is when the provider last confirmed the
  // account.
  `ALTER TABLE sessions ADD COLUMN refresh_token BLOB;
   ALTER TABLE sessions ADD COLUMN checked_at INTEGER NOT NULL DEFAULT 0;`,
];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

export function migrate(db: Db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
