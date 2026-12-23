import { describe, expect, test } from "bun:test";
import { type Connection, type ConnectionState, Store } from "@vitals/client-runtime";
import { LiveSample } from "@vitals/contracts";
import * as Schema from "effect/Schema";

import { LiveData } from "../src/state/live.ts";

const connection: Connection = {
  state: new Store<ConnectionState>({ _tag: "Idle" }),
  call: async () => ({ ok: true, value: undefined }),
  watch: () => () => {},
  wake: () => {},
  suspend: () => {},
  dispose: () => {},
};

const sample = (extra: Record<string, unknown>) => Schema.decodeUnknownSync(LiveSample)({ seq: 1, at: 1, ...extra });

const cpu = (overall: number) => ({ cpu: { overall, performance: overall, efficiency: overall, perCore: [{ id: 0, percent: overall, isPerformance: true }] } });

const network = { network: { inBytesPerSec: 10, outBytesPerSec: 20, wifiRssi: null, primaryInterface: "en0" } };

describe("LiveData listeners", () => {
  test("a reading's listener wakes only for samples that carry it", () => {
    const live = new LiveData(connection);
    const woke: Array<string> = [];
    live.series("cpu").subscribe(() => woke.push("cpu"));
    live.series("netIn").subscribe(() => woke.push("netIn"));
    live.cores.subscribe(() => woke.push("cores"));
    live.ingest(sample(network));
    expect(woke).toEqual(["netIn"]);
    live.ingest(sample(cpu(40)));
    expect(woke).toEqual(["netIn", "cpu", "cores"]);
    live.dispose();
  });

  test("the fan trace follows the fastest fan, as the number does", () => {
    const live = new LiveData(connection);
    live.ingest(sample({ fans: [{ id: 0, rpm: 1200, minRpm: 0, maxRpm: 5000 }, { id: 1, rpm: 2400, minRpm: 0, maxRpm: 5000 }] }));
    live.ingest(sample(network));
    expect(live.series("fan").values()).toEqual([2400]);
    live.dispose();
  });

  test("values are copied once per change and shared until the next one", () => {
    const live = new LiveData(connection);
    live.ingest(sample(cpu(40)));
    const values = live.series("cpu").values();
    const rows = live.cores.rows();
    live.ingest(sample(network));
    expect(live.series("cpu").values()).toBe(values);
    expect(live.cores.rows()).toBe(rows);
    live.ingest(sample(cpu(60)));
    expect(live.series("cpu").values()).toEqual([40, 60]);
    expect(live.cores.rows()).toEqual([[40, 60]]);
    live.dispose();
  });

  test("core lines go away when the Mac stops sending per-core values", () => {
    const live = new LiveData(connection);
    const woke: Array<string> = [];
    live.cores.subscribe(() => woke.push("cores"));
    live.ingest(sample(cpu(40)));
    live.ingest(sample({ cpu: { overall: 30, performance: 30, efficiency: 30, perCore: [] } }));
    expect(woke).toEqual(["cores", "cores"]);
    expect(live.cores.rows()).toEqual([]);
    live.ingest(sample({ cpu: { overall: 30, performance: 30, efficiency: 30, perCore: [{ id: 0, percent: 1, isPerformance: true }, { id: 1, percent: 2, isPerformance: true }] } }));
    live.ingest(sample(cpu(5)));
    expect(live.cores.rows()).toEqual([[1, 5]]);
    live.dispose();
  });
});
