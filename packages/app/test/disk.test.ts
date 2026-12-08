import { describe, expect, test } from "bun:test";
import { DiskReport } from "@vitals/contracts";
import * as Schema from "effect/Schema";

import { decodeSavedDisk, diskDetail, diskRows, needsSizing, opensBreakdown, RESIZE_AFTER_MS } from "../src/state/disk.ts";

const GB = 1024 ** 3;

const report = (extra: Record<string, unknown>) =>
  Schema.decodeUnknownSync(DiskReport)({
    sizedAt: 1_000,
    sizing: null,
    freeBytes: 74 * GB,
    totalBytes: 494 * GB,
    categories: [
      { id: "applications", bytes: 38 * GB, items: [{ name: "Xcode", bytes: 12 * GB, note: null }], unreadable: [] },
      { id: "documents", bytes: null, items: [], unreadable: [] },
      { id: "developer", bytes: 96 * GB, items: [{ name: "iOS simulators", bytes: 22 * GB, note: null }, { name: "Xcode DerivedData", bytes: 19 * GB, note: null }], unreadable: [] },
      { id: "mail", bytes: null, items: [], unreadable: ["Mail", "Messages"] },
      { id: "system", bytes: 31 * GB, items: [], unreadable: [] },
      { id: "other", bytes: 120 * GB, items: [], unreadable: ["Mail", "Messages"] },
    ],
    ...extra,
  });

describe("diskRows", () => {
  test("sorts biggest first once sizing is done, with Everything else last", () => {
    expect(diskRows(report({})).map((row) => row.id)).toEqual(["developer", "applications", "system", "documents", "mail", "other"]);
  });

  test("keeps the Mac's fixed order while sizing", () => {
    const sizing = report({ sizing: { startedAt: 2_000, done: 3, total: 9 } });
    expect(diskRows(sizing).map((row) => row.id)).toEqual(["applications", "documents", "developer", "mail", "system", "other"]);
  });
});

describe("diskDetail", () => {
  const rows = new Map(report({}).categories.map((row) => [row.id, row]));
  const row = (id: string) => {
    const found = rows.get(id);
    if (found === undefined) throw new Error(id);
    return found;
  };

  test("names the biggest items with their sizes", () => {
    expect(diskDetail(row("developer"), false)).toBe("iOS simulators 22 GB · Xcode DerivedData 19 GB");
  });

  test("an unread folder gets the reason and where to allow it, never a size", () => {
    expect(diskDetail(row("mail"), false)).toBe("Vitals can't read Mail and Messages. Allow it in System Settings › Privacy & Security.");
    expect(diskDetail(row("other"), false)).toBe("Folders Vitals doesn't sort yet or can't read");
  });

  test("an unsized row says it's sizing or not sized, not zero", () => {
    expect(diskDetail(row("documents"), true)).toBe("Sizing");
    expect(diskDetail(row("documents"), false)).toBe("Not sized yet");
  });

  test("macOS and system has no breakdown", () => {
    expect(diskDetail(row("system"), false)).toBe("Can't be removed");
    expect(opensBreakdown(row("system"))).toBe(false);
    expect(opensBreakdown(row("mail"))).toBe(true);
    expect(opensBreakdown(row("documents"))).toBe(false);
  });
});

describe("needsSizing", () => {
  test("asks when never sized or over a day old, and not while sizing", () => {
    expect(needsSizing(null, 0)).toBe(true);
    expect(needsSizing(report({ sizedAt: null }), 0)).toBe(true);
    expect(needsSizing(report({}), 1_000 + RESIZE_AFTER_MS + 1)).toBe(true);
    expect(needsSizing(report({}), 1_000 + 60_000)).toBe(false);
    expect(needsSizing(report({ sizedAt: null, sizing: { startedAt: 1, done: 0, total: 9 } }), 0)).toBe(false);
  });
});

test("a saved report decodes, and a damaged one is ignored", () => {
  const saved = JSON.stringify({ owner: "dev-1", mac: "Prometheus", report: Schema.encodeSync(DiskReport)(report({})) });
  expect(decodeSavedDisk(saved)._tag).toBe("Some");
  expect(decodeSavedDisk("{")._tag).toBe("None");
});
