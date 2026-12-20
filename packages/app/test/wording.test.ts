import { describe, expect, test } from "bun:test";

import { clipAge } from "../src/features/clips/format.ts";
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
