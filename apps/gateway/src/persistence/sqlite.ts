import { Database } from "bun:sqlite";

export interface Schema {
  readonly version: number;
  readonly sql: string;
}

const PRAGMAS = [
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = NORMAL",
  "PRAGMA busy_timeout = 5000",
  "PRAGMA journal_size_limit = 33554432",
  "PRAGMA checkpoint_fullfsync = ON",
];

/**
 * Opens a database at exactly `schema.version`. A file at any other version (an older build, or
 * none) is emptied and rebuilt in place, so the Mac app's read-only handle on activity.db keeps
 * pointing at the live file.
 */
export const openDatabase = (path: string, schema: Schema): Database => {
  const db = new Database(path, { create: true, strict: true });
  for (const pragma of PRAGMAS) db.run(pragma);
  if (db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version !== schema.version) rebuild(db, schema);
  db.run("PRAGMA foreign_keys = ON");
  return db;
};

const rebuild = (db: Database, schema: Schema): void => {
  const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  db.transaction(() => {
    for (const { name } of tables) db.run(`DROP TABLE "${name.replaceAll('"', '""')}"`);
  })();
  db.run("PRAGMA auto_vacuum = INCREMENTAL");
  db.run("VACUUM");
  db.transaction(() => {
    db.run(schema.sql);
    db.run(`PRAGMA user_version = ${schema.version}`);
  })();
};
