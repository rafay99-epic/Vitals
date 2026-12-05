import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ACTIVITY_SCHEMA, REMOTE_SCHEMA } from "../src/persistence/schema.ts";
import { openDatabase } from "../src/persistence/sqlite.ts";

const withPath = (body: (path: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "vitals-schema-"));
  try {
    body(join(dir, "remote.db"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const tables = (db: Database) =>
  db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);

test("a database from an older build is emptied and rebuilt with incremental auto-vacuum", () =>
  withPath((path) => {
    const old = new Database(path, { create: true, strict: true });
    old.run("CREATE TABLE migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
    old.run("CREATE TABLE devices (id TEXT PRIMARY KEY)");
    old.run("INSERT INTO devices VALUES ('old-phone')");
    old.close();

    const db = openDatabase(path, REMOTE_SCHEMA);
    expect(tables(db)).not.toContain("migrations");
    expect(db.query("SELECT id FROM devices").all()).toEqual([]);
    expect(db.query<{ auto_vacuum: number }, []>("PRAGMA auto_vacuum").get()?.auto_vacuum).toBe(2);
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(REMOTE_SCHEMA.version);
    db.close();
  }));

test("a database at the current version keeps its rows", () =>
  withPath((path) => {
    const first = openDatabase(path, REMOTE_SCHEMA);
    first.run("INSERT INTO devices (id, name, platform, model, app_version, scopes, created_at) VALUES ('phone', 'P', 'ios', 'P', '1', '[]', 0)");
    first.close();

    const again = openDatabase(path, REMOTE_SCHEMA);
    expect(again.query("SELECT id FROM devices").all()).toEqual([{ id: "phone" }]);
    again.close();
  }));

test("activity.db rebuilds in place while a read-only reader holds it open", () =>
  withPath((path) => {
    const old = new Database(path, { create: true, strict: true });
    old.run("PRAGMA journal_mode=WAL");
    old.run("CREATE TABLE events (seq INTEGER PRIMARY KEY)");
    old.run("INSERT INTO events VALUES (500)");
    old.close();
    const reader = new Database(path, { readonly: true });
    expect(reader.query("SELECT seq FROM events").all()).toEqual([{ seq: 500 }]);

    const db = openDatabase(path, ACTIVITY_SCHEMA);
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version).toBe(ACTIVITY_SCHEMA.version);
    expect(reader.query("SELECT count(*) AS n FROM events").get()).toEqual({ n: 0 });
    reader.close();
    db.close();
  }));
