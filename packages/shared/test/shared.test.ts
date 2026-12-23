import { describe, expect, test } from "bun:test";

import { byteParts, formatBytes, formatCelsius, formatClock, formatCpuShare, formatWhen, routeWord, formatLatency, formatMinutes, formatPercent, formatRpm, formatWatts, groupDigits, newId, RingBuffer, uuidv7 } from "../src/index.ts";

describe("format", () => {
  test("bytes scale through units and reject junk", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 ** 5 * 3)).toBe("3072 TB");
    expect(formatBytes(0.5)).toBe("1 B");
    expect(formatPercent(null)).toBe("--");
  });

  test("bytes drop a trailing .0 and decimals from 100 up", () => {
    expect(formatBytes(820 * 1024 ** 2)).toBe("820 MB");
    expect(formatBytes(200 * 1024 ** 2)).toBe("200 MB");
    expect(formatBytes(3.1 * 1024 ** 3)).toBe("3.1 GB");
    expect(formatBytes(12 * 1024 ** 3)).toBe("12 GB");
    expect(formatBytes(99.96 * 1024 ** 2)).toBe("100 MB");
    expect(formatBytes(150.4 * 1024 ** 3)).toBe("150 GB");
    expect(formatBytes(3.14 * 1024 ** 3, 0)).toBe("3 GB");
  });

  test("live byte readings keep one decimal so they never jump width", () => {
    expect(byteParts(3 * 1024 ** 2, 1, "fixed")).toEqual({ value: "3.0", unit: "MB" });
    expect(byteParts(5.1 * 1024 ** 2, 1, "fixed")).toEqual({ value: "5.1", unit: "MB" });
    expect(byteParts(820 * 1024 ** 2, 1, "fixed")).toEqual({ value: "820", unit: "MB" });
    expect(byteParts(512, 1, "fixed")).toEqual({ value: "512", unit: "B" });
    expect(byteParts(3 * 1024 ** 2)).toEqual({ value: "3", unit: "MB" });
  });

  test("watts: a scale trims, a live value keeps one decimal", () => {
    expect(formatWatts(0)).toBe("0 W");
    expect(formatWatts(4.2)).toBe("4.2 W");
    expect(formatWatts(4)).toBe("4 W");
    expect(formatWatts(23.4)).toBe("23 W");
    expect(formatWatts(4, "fixed")).toBe("4.0 W");
    expect(formatWatts(12.46, "fixed")).toBe("12.5 W");
    expect(formatWatts(null)).toBe("--");
  });

  test("temperature reads one way", () => {
    expect(formatCelsius(68.6)).toBe("69 °C");
    expect(formatCelsius(null)).toBe("--");
  });

  test("whole numbers from 1000 up group their digits", () => {
    expect(formatRpm(2413.4)).toBe("2,413 rpm");
    expect(formatRpm(980)).toBe("980 rpm");
    expect(groupDigits("7139")).toBe("7,139");
    expect(groupDigits("1234567")).toBe("1,234,567");
    expect(groupDigits("\u22121234.5678")).toBe("\u22121,234.5678");
    expect(groupDigits("--")).toBe("--");
  });

  test("minutes read as hours and minutes", () => {
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(180)).toBe("3 h");
    expect(formatMinutes(190)).toBe("3 h 10 min");
    expect(formatMinutes(0)).toBe("0 min");
  });
});

describe("RingBuffer", () => {
  test("keeps the newest values in order once full", () => {
    const buffer = new RingBuffer(3);
    for (const value of [1, 2, 3, 4, 5]) buffer.push(value);
    expect(buffer.length).toBe(3);
    expect(buffer.toArray()).toEqual([3, 4, 5]);
    expect(buffer.at(0)).toBe(3);
    expect(buffer.at(3)).toBeNaN();
    expect(buffer.at(-1)).toBeNaN();
    expect(new RingBuffer(4).at(0)).toBeNaN();
    expect(() => new RingBuffer(0)).toThrow(RangeError);
  });
});

describe("ids", () => {
  test("uuidv7 encodes time, version and variant", () => {
    const id = uuidv7(0x0189_abcd_ef01, new Uint8Array(16).fill(0xff));
    expect(id).toBe("0189abcd-ef01-7fff-bfff-ffffffffffff");
  });

  test("newId is unique and sorts by creation time", () => {
    const ids = Array.from({ length: 200 }, () => newId());
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))).toBe(true);
    expect(newId().slice(0, 8) >= (ids[0] ?? "").slice(0, 8)).toBe(true);
  });
});

describe("formatLatency", () => {
  test("milliseconds under a second, seconds from there", () => {
    expect(formatLatency(17)).toBe("17 ms");
    expect(formatLatency(722)).toBe("722 ms");
    expect(formatLatency(7778)).toBe("7.8 s");
  });
});

describe("formatCpuShare", () => {
  test("rescales per-core percent to the whole Mac", () => {
    expect(formatCpuShare(219, 10)).toBe("22%");
    expect(formatCpuShare(1000, 10)).toBe("100%");
  });
  test("a busy process never reads 0%", () => {
    expect(formatCpuShare(3, 10)).toBe("<1%");
    expect(formatCpuShare(0, 10)).toBe("0%");
  });
  test("an unknown core count keeps the raw reading", () => {
    expect(formatCpuShare(47, 0)).toBe("47%");
  });
});

describe("formatClock", () => {
  test("seconds only when asked", () => {
    const at = new Date(2026, 11, 21, 5, 24, 7).getTime();
    expect(formatClock(at)).not.toContain(":07");
    expect(formatClock(at, "second")).toContain("24:07");
  });
});

describe("formatWhen", () => {
  const now = new Date(2026, 11, 21, 18, 0).getTime();
  test("names today and yesterday", () => {
    expect(formatWhen(new Date(2026, 11, 21, 6, 8).getTime(), now).startsWith("Today ")).toBe(true);
    expect(formatWhen(new Date(2026, 11, 20, 23, 50).getTime(), now).startsWith("Yesterday ")).toBe(true);
  });
  test("older days keep the date", () => {
    const text = formatWhen(new Date(2026, 11, 18, 6, 8).getTime(), now);
    expect(text.startsWith("Today") || text.startsWith("Yesterday")).toBe(false);
  });
});

describe("routeWord", () => {
  test("a saved Wi-Fi address is Wi-Fi even when the connection calls it tailnet", () => {
    expect(routeWord("tailnet", "http://192.168.1.20:47810")).toBe("Wi-Fi");
    expect(routeWord("tailnet", null)).toBe("Wi-Fi");
  });
  test("a saved Tailscale address is Tailscale", () => {
    expect(routeWord("tailnet", "https://mac.tail1234.ts.net:7443")).toBe("Tailscale");
    expect(routeWord("lan", "https://mac.tail1234.ts.net:7443")).toBe("Wi-Fi");
  });
});
