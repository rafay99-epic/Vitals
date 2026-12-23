import { describe, expect, test } from "bun:test";

import { clipAge, formatAmount, inlineAge, metaLine, timeLeft } from "../src/features/clips/format.ts";
import { alertTitle } from "../src/notifications/titles.ts";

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
    // A total that rounds to 100 reads whole on both sides.
    expect(formatAmount(99.97 * MB, 99.97 * MB, false)).toBe("100 of 100 MB");
  });
  test("plain bytes have no decimals, and an unknown total shows just what's done", () => {
    expect(formatAmount(300, 800)).toBe("300 of 800 B · 37%");
    expect(formatAmount(3 * MB, 0)).toBe("3 MB");
  });
});

describe("inlineAge", () => {
  test("fits after Sized in a sentence", () => {
    expect(`Sized ${inlineAge(noon - 10_000, noon)}`).toBe("Sized just now");
    expect(`Sized ${inlineAge(noon - 5 * MINUTE, noon)}`).toBe("Sized 5 min ago");
    expect(`Sized ${inlineAge(noon - 24 * 60 * MINUTE, noon)}`).toBe("Sized yesterday");
  });
});

describe("timeLeft", () => {
  const steady = (perSecond: number, seconds: number) => Array.from({ length: seconds * 4 + 1 }, (_, index) => ({ at: noon + index * 250, done: index * 250 * perSecond / 1000 }));
  const end = noon + 5000;

  test("a steady rate gives about how long is left", () => {
    expect(timeLeft(steady(1_000_000, 5), 125_000_000, end)).toBe("about 2 min left");
  });

  test("nothing until there is enough to go on, or once it stops moving", () => {
    expect(timeLeft(steady(1_000_000, 2), 125_000_000, noon + 2000)).toBeNull();
    expect(timeLeft(steady(1_000_000, 5), 125_000_000, end + 4000)).toBeNull();
    expect(timeLeft(steady(0, 5), 125_000_000, end)).toBeNull();
    expect(timeLeft(steady(1_000_000, 5), 5_000_000, end)).toBeNull();
  });

  test("nothing while the rate swings", () => {
    const swinging = steady(1_000_000, 5).map((sample) => (sample.at > noon + 2500 ? { ...sample, done: 2_500_000 + (sample.at - noon - 2500) * 100 } : sample));
    expect(timeLeft(swinging, 125_000_000, end)).toBeNull();
  });
});

describe("alertTitle", () => {
  test("a tight memory alert is named for being tight, not full", () => {
    expect(alertTitle({ rule: "memoryPressure", severity: "warning" })).not.toBe(alertTitle({ rule: "memoryPressure", severity: "critical" }));
  });
});
