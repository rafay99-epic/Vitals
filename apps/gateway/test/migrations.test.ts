import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { REMOTE_MIGRATIONS } from "../src/persistence/migrations.ts";
import { openDatabase } from "../src/persistence/sqlite.ts";

describe("remote migrations", () => {
  test("a database made without incremental auto-vacuum switches to it once, keeping its rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "vitals-migrate-"));
    const path = join(dir, "remote.db");
    const legacy = new Database(path, { create: true, strict: true });
    legacy.run("PRAGMA journal_mode = WAL");
    legacy.run("CREATE TABLE notes (text TEXT)");
    legacy.run("INSERT INTO notes VALUES ('kept')");
    legacy.close();

    const opened = openDatabase(path, REMOTE_MIGRATIONS);
    const mode = opened.query<{ auto_vacuum: number }, []>("PRAGMA auto_vacuum").get()?.auto_vacuum;
    const notes = opened.query<{ text: string }, []>("SELECT text FROM notes").all();
    opened.close();
    rmSync(dir, { recursive: true, force: true });

    expect(mode).toBe(2);
    expect(notes).toEqual([{ text: "kept" }]);
  });

  test("a database with another branch's push_tokens table still migrates", () => {
    const dir = mkdtempSync(join(tmpdir(), "vitals-migrate-"));
    const path = join(dir, "remote.db");
    const before = openDatabase(path, REMOTE_MIGRATIONS.filter((migration) => migration.id <= 8));
    before.run("CREATE TABLE push_tokens (device_id TEXT PRIMARY KEY, provider TEXT NOT NULL, token TEXT NOT NULL, updated_at INTEGER NOT NULL)");
    before.close();

    const after = openDatabase(path, REMOTE_MIGRATIONS);
    const tables = after.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    const columns = after.query<{ name: string }, []>("PRAGMA table_info(drops)").all().map((row) => row.name);
    after.close();
    rmSync(dir, { recursive: true, force: true });

    expect(tables).toContain("apns_tokens");
    expect(columns).toContain("offer_key");
  });

  test("devices that could operate the Mac gain files, and phones with files gain fsRead, once", () => {
    const dir = mkdtempSync(join(tmpdir(), "vitals-migrate-"));
    const path = join(dir, "remote.db");
    const before = openDatabase(path, REMOTE_MIGRATIONS.filter((migration) => migration.id < 4));
    const insert = before.prepare("INSERT INTO devices (id, name, platform, model, app_version, scopes, created_at) VALUES (?, 'P', 'android', 'P', '1', ?, 0)");
    insert.run("operator", JSON.stringify(["read", "operate"]));
    insert.run("reader", JSON.stringify(["read"]));
    insert.run("already", JSON.stringify(["read", "operate", "files"]));
    before.prepare("INSERT INTO devices (id, name, platform, model, app_version, scopes, created_at) VALUES ('browser', 'B', 'web', 'B', '1', ?, 0)").run(JSON.stringify(["read", "operate"]));
    before.close();

    const after = openDatabase(path, REMOTE_MIGRATIONS);
    const scopes = Object.fromEntries(
      after.query<{ id: string; scopes: string }, []>("SELECT id, scopes FROM devices").all().map((row) => [row.id, JSON.parse(row.scopes)]),
    );
    after.close();
    rmSync(dir, { recursive: true, force: true });

    expect(scopes).toEqual({
      operator: ["read", "operate", "files", "fsRead"],
      reader: ["read"],
      already: ["read", "operate", "files", "fsRead"],
      browser: ["read", "operate", "files"],
    });
  });
});
