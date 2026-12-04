import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RETENTION_MS } from "@vitals/contracts";

import { dropFiles } from "../src/drop/DropFiles.ts";
import { ACTIVITY_MIGRATIONS, REMOTE_MIGRATIONS } from "../src/persistence/migrations.ts";
import { openDatabase } from "../src/persistence/sqlite.ts";
import { type Gateway, startGateway } from "./harness.ts";

const DAY = 86_400_000;
const NOW = Date.now();
const EXPIRED = NOW - RETENTION_MS - DAY;
const RECENT = NOW - DAY;

let gateway: Gateway | null = null;

afterEach(async () => {
  await gateway?.stop();
  gateway = null;
});

const seedActivity = (dataDir: string) => {
  const db = openDatabase(join(dataDir, "activity.db"), ACTIVITY_MIGRATIONS);
  const event = db.prepare("INSERT INTO events (event_id, at, received_at, source, level, kind, data_json) VALUES (?, ?, ?, 'gateway', 'info', 'test', '{}')");
  event.run("event-old", EXPIRED, EXPIRED);
  event.run("event-new", RECENT, RECENT);
  const system = db.prepare("INSERT INTO system_events (at, event_json) VALUES (?, '{}')");
  system.run(EXPIRED);
  system.run(RECENT);
  const connection = db.prepare("INSERT INTO connections (id, device_id, opened_at) VALUES (?, 'phone', ?)");
  connection.run("conn-old", EXPIRED);
  connection.run("conn-new", RECENT);
  const frame = db.prepare("INSERT INTO frames (connection_id, at, dir, tag, bytes) VALUES ('conn-new', ?, 'in', 'Request', 10)");
  frame.run(NOW - 4 * DAY);
  frame.run(NOW - 3_600_000);
  db.close();
};

const clipFile = (dataDir: string, name: string) => join(dataDir, "clips", name);

const seedClips = (dataDir: string) => {
  mkdirSync(join(dataDir, "clips"), { recursive: true });
  const db = openDatabase(join(dataDir, "remote.db"), REMOTE_MIGRATIONS);
  const insert = db.prepare("INSERT INTO clips (id, kind, at, text, bytes, pinned, stored, mime) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const [id, at, pinned] of [
    ["clip-old-image", EXPIRED, 0],
    ["clip-new-image", RECENT, 0],
    ["clip-old-pinned", EXPIRED, 1],
  ] as const) {
    writeFileSync(clipFile(dataDir, `${id}.png`), "png");
    insert.run(id, "image", at, null, 3, pinned, `${id}.png`, "image/png");
  }
  // Big enough to leave whole pages free once deleted, so the vacuum has something to give back.
  insert.run("clip-old-text", "text", EXPIRED, "x".repeat(200_000), 0, 0, null, null);
  db.close();
};

const dropFolder = (dataDir: string, id: string) => join(dataDir, "drop", id);

const seedDrops = (dataDir: string) => {
  const db = openDatabase(join(dataDir, "remote.db"), REMOTE_MIGRATIONS);
  const phone = JSON.stringify({ _tag: "Device", deviceId: "phone", name: "Pixel" });
  const mac = JSON.stringify({ _tag: "Mac", name: "Mac" });
  const drop = db.prepare(
    "INSERT INTO drops (id, device_id, incoming, from_json, to_json, state, created_at, updated_at) VALUES (?, 'phone', ?, ?, ?, ?, ?, ?)",
  );
  const file = db.prepare("INSERT INTO drop_files (drop_id, id, ord, name, size) VALUES (?, '0', 0, 'a.bin', 4)");
  for (const [id, incoming, state, createdAt, updatedAt] of [
    ["drop-old-done", 1, "done", EXPIRED, EXPIRED],
    ["drop-old-failed", 1, "failed", EXPIRED, EXPIRED],
    ["drop-old-cancelled", 0, "cancelled", EXPIRED, EXPIRED],
    ["drop-new-done", 1, "done", RECENT, RECENT],
    ["drop-running", 1, "running", EXPIRED, NOW],
  ] as const) {
    drop.run(id, incoming, incoming === 1 ? phone : mac, incoming === 1 ? mac : phone, state, createdAt, updatedAt);
    file.run(id);
    mkdirSync(dropFolder(dataDir, id), { recursive: true });
    writeFileSync(join(dropFolder(dataDir, id), "0"), "data");
  }
  db.close();
};

const waitFor = async (check: () => boolean, what: string) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error(`timed out waiting for ${what}`);
};

const column = (db: Database, sql: string): Array<string | number> =>
  db
    .query<Record<string, string | number>, []>(sql)
    .all()
    .map((row) => Object.values(row)[0] ?? "");

describe("retention", () => {
  test("one sweep keeps RETENTION_DAYS everywhere, never touching pinned clips or going drops", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "vitals-retention-"));
    seedActivity(dataDir);
    seedClips(dataDir);
    seedDrops(dataDir);

    gateway = await startGateway(dataDir, undefined, { retentionStartMs: 0 });
    // Drops are the last store the sweep visits, so their folder going means the rest already ran.
    await waitFor(() => !existsSync(dropFolder(dataDir, "drop-old-done")), "the first sweep");

    const activity = new Database(join(dataDir, "activity.db"), { readonly: true });
    const remote = new Database(join(dataDir, "remote.db"), { readonly: true });

    expect(column(activity, "SELECT event_id FROM events WHERE kind = 'test'")).toEqual(["event-new"]);
    expect(column(activity, "SELECT at FROM system_events")).toEqual([RECENT]);
    expect(column(activity, "SELECT id FROM connections")).toEqual(["conn-new"]);
    expect(column(activity, "SELECT count(*) FROM frames")).toEqual([1]);

    expect(column(remote, "SELECT id FROM clips ORDER BY id")).toEqual(["clip-new-image", "clip-old-pinned"]);
    expect(existsSync(clipFile(dataDir, "clip-old-image.png"))).toBe(false);
    expect(existsSync(clipFile(dataDir, "clip-new-image.png"))).toBe(true);
    expect(existsSync(clipFile(dataDir, "clip-old-pinned.png"))).toBe(true);

    expect(column(remote, "SELECT id FROM drops ORDER BY id")).toEqual(["drop-new-done", "drop-running"]);
    expect(column(remote, "SELECT drop_id FROM drop_files ORDER BY drop_id")).toEqual(["drop-new-done", "drop-running"]);
    for (const id of ["drop-old-done", "drop-old-failed", "drop-old-cancelled"]) expect(existsSync(dropFolder(dataDir, id))).toBe(false);
    for (const id of ["drop-new-done", "drop-running"]) expect(existsSync(join(dropFolder(dataDir, id), "0"))).toBe(true);

    expect(column(remote, "PRAGMA freelist_count")).toEqual([0]);
    activity.close();
    remote.close();
  });

  test("removing a drop's files never reaches outside the drop folder", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "vitals-retention-"));
    const files = dropFiles(dataDir);
    await files.prepare(new Set());
    writeFileSync(join(dataDir, "remote.db"), "keep");
    mkdirSync(join(dataDir, "clips"));
    for (const id of ["..", "../clips", "", ".", "a/../../clips"]) await files.removeDrop(id);
    const kept = [existsSync(join(dataDir, "remote.db")), existsSync(join(dataDir, "clips")), existsSync(files.dir)];
    rmSync(dataDir, { recursive: true, force: true });
    expect(kept).toEqual([true, true, true]);
  });
});
