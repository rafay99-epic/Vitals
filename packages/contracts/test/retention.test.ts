import { expect, test } from "bun:test";

import retention from "../fixtures/bridge/retention.json" with { type: "json" };
import { RETENTION_DAYS, RETENTION_MS } from "../src/retention.ts";

test("the retention fixture the Mac decodes matches the constant", () => {
  expect(retention).toEqual({ retentionDays: RETENTION_DAYS });
  expect(RETENTION_MS).toBe(RETENTION_DAYS * 24 * 60 * 60 * 1000);
});
