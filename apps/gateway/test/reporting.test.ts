import { describe, expect, test } from "bun:test";

import { safeInfo } from "../src/reporting/Reporting.ts";

describe("error reports", () => {
  test("info lines keep only the connection fields that are safe to send", () => {
    expect(safeInfo({ clientVersion: "0.84", route: "wifi", durationMs: 1200, reason: "closed", deviceId: "d1", path: "/Users/abdul/secret" })).toEqual({
      clientVersion: "0.84",
      route: "wifi",
      durationMs: 1200,
      reason: "closed",
    });
    expect(safeInfo(null)).toEqual({});
    expect(safeInfo({ route: { nested: true } })).toEqual({});
  });
});
