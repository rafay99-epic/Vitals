import { describe, expect, test } from "bun:test";
import { type Connection, type ConnectionState, Store } from "@vitals/client-runtime";
import { LiveSample } from "@vitals/contracts";
import * as Schema from "effect/Schema";

import { decodeLiveSnapshot, LiveData } from "../src/state/live.ts";
import { freshnessOf } from "../src/state/vitals.ts";

const idle = (): Connection => ({
  state: new Store<ConnectionState>({ _tag: "Idle" }),
  call: () => new Promise(() => {}),
  watch: () => () => {},
  wake: () => {},
  suspend: () => {},
  dispose: () => {},
});

const sample = (seq: number, extra: Record<string, unknown>) => Schema.decodeUnknownSync(LiveSample)({ seq, at: seq, ...extra });
const network = { network: { inBytesPerSec: 7, outBytesPerSec: 20, wifiRssi: null, primaryInterface: "en0" } };

describe("the kept reading", () => {
  test("decodes what the phone wrote and refuses anything else", () => {
    const kept = { owner: "dev-1", at: 1_000, sample: sample(1, {}) };
    expect(decodeLiveSnapshot(JSON.stringify(kept))._tag).toBe("Some");
    expect(decodeLiveSnapshot("{")._tag).toBe("None");
    expect(decodeLiveSnapshot(JSON.stringify({ owner: "dev-1", at: "soon", sample: {} }))._tag).toBe("None");
  });

  test("shows until the first live sample, which replaces it instead of merging into it", () => {
    const live = new LiveData(idle());
    live.restore(sample(1, network), 1_000);
    expect(live.readingAt.get()).toBe(1_000);
    expect(live.latest.get()?.network?.inBytesPerSec).toBe(7);
    live.ingest(sample(2, { cpu: { overall: 40, performance: 40, efficiency: 40, perCore: [] } }));
    expect(live.latest.get()?.network).toBeUndefined();
    expect(live.readingAt.get()).toBe(live.receivedAt);
    live.restore(sample(3, network), 5);
    expect(live.latest.get()?.seq).toBe(2);
    live.dispose();
  });
});

describe("freshness", () => {
  const minute = 60_000;
  test("live only while the session sends, grey after 10 s quiet, gone after 30 minutes", () => {
    expect(freshnessOf(false, null, 0)).toEqual({ kind: "none" });
    expect(freshnessOf(true, 1_000, 5_000)).toEqual({ kind: "live" });
    expect(freshnessOf(true, 1_000, 12_000)).toEqual({ kind: "saved", at: 1_000 });
    expect(freshnessOf(false, 1_000, 2_000)).toEqual({ kind: "saved", at: 1_000 });
    expect(freshnessOf(false, 0, 31 * minute)).toEqual({ kind: "old", at: 0 });
  });
});
