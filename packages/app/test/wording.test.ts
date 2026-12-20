import { describe, expect, test } from "bun:test";

import { clipAge, formatAmount, metaLine } from "../src/features/clips/format.ts";
import { alertTitle } from "../src/notifications/titles.ts";
import { sizedAgo } from "../src/state/disk.ts";

const MINUTE = 60_000;
const noon = new Date(2026, 11, 20, 12, 0).getTime();

describe("clipAge", () => {
  test("reads as an age, never a bare duration", () => {
    expect(clipAge(noon - 20_000, noon)).toBe("Just now");
    expect(clipAge(noon - 5 * MINUTE, noon)).toBe("5 min ago");
    expect(clipAge(noon - 2 * 60 * MINUTE, noon)).toBe("2 h ago");
    expect(clipAge(noon - 24 * 60 * MINUTE, noon)).toBe("Yesterday");
  });
});

describe("metaLine", () => {
  test("an age after a dot is lowercase, one on its own is not", () => {
    expect(metaLine(["1.8 MB", null], noon - 20_000, noon)).toBe("1.8 MB · just now");
    expect(metaLine(["Sent"], noon - 24 * 60 * MINUTE, noon)).toBe("Sent · yesterday");
    expect(metaLine([null, ""], noon - 20_000, noon)).toBe("Just now");
  });
});

describe("formatAmount", () => {
  const MB = 1024 * 1024;
  test("done keeps one decimal in the total's unit, then the share done", () => {
    expect(formatAmount(3 * MB, 7.9 * MB)).toBe("3.0 of 7.9 MB · 37%");
    expect(formatAmount(0, 7.9 * MB)).toBe("0.0 of 7.9 MB · 0%");
  });
  test("from 100 of a unit up, both sides are whole", () => {
    expect(formatAmount(342.4 * MB, 400 * MB)).toBe("342 of 400 MB · 85%");
    expect(formatAmount(0, 400 * MB, false)).toBe("0 of 400 MB");
    expect(formatAmount(400 * MB, 400 * MB)).toBe("400 of 400 MB · 100%");
  });
  test("plain bytes have no decimals, and an unknown total shows just what's done", () => {
    expect(formatAmount(300, 800)).toBe("300 of 800 B · 37%");
    expect(formatAmount(3 * MB, 0)).toBe("3 MB");
  });
});

describe("sizedAgo", () => {
  test("fits after Sized in a sentence", () => {
    expect(`Sized ${sizedAgo(noon - 10_000, noon)}`).toBe("Sized just now");
    expect(`Sized ${sizedAgo(noon - 5 * MINUTE, noon)}`).toBe("Sized 5 min ago");
    expect(`Sized ${sizedAgo(noon - 24 * 60 * MINUTE, noon)}`).toBe("Sized yesterday");
  });
});

describe("alertTitle", () => {
  test("a tight memory alert is named for being tight, not full", () => {
    expect(alertTitle({ rule: "memoryPressure", severity: "warning" })).not.toBe(alertTitle({ rule: "memoryPressure", severity: "critical" }));
  });
});
