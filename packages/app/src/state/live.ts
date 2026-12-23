import type { Connection } from "@vitals/client-runtime";
import { Store } from "@vitals/client-runtime";
import { LiveSample, type Topic } from "@vitals/contracts";
import { RingBuffer } from "@vitals/shared";
import type { GridSource, SeriesSource } from "@vitals/ui";
import * as Schema from "effect/Schema";

const CAPACITY = 60;

/** The last reading as the phone keeps it on disk between launches, for one pairing (`owner` is this phone's device id). */
const LiveSnapshot = Schema.Struct({ owner: Schema.String, at: Schema.Number, sample: LiveSample });
export type LiveSnapshot = typeof LiveSnapshot.Type;
export const decodeLiveSnapshot = Schema.decodeUnknownOption(Schema.fromJsonString(LiveSnapshot));

export type SeriesKey =
  | "cpu"
  | "pCluster"
  | "eCluster"
  | "gpu"
  | "cpuTemp"
  | "gpuTemp"
  | "fan"
  | "memoryUsed"
  | "memApp"
  | "memWired"
  | "memCompressed"
  | "memCached"
  | "swap"
  | "battery"
  | "batteryWatts"
  | "cpuWatts"
  | "gpuWatts"
  | "socWatts"
  | "netIn"
  | "netOut"
  | "diskRead"
  | "diskWrite";

/** The fastest fan, the one a Mac with several is judged by: the Fans number and its trace both show it. */
export const fastestRpm = (sample: LiveSample | null): number | null => {
  const fans = sample?.fans ?? [];
  return fans.length === 0 ? null : Math.max(...fans.map((fan) => fan.rpm));
};

type Extractor = (sample: LiveSample) => number | null | undefined;

const EXTRACTORS: Record<SeriesKey, Extractor> = {
  cpu: (sample) => sample.cpu?.overall,
  pCluster: (sample) => sample.cpu?.performance,
  eCluster: (sample) => sample.cpu?.efficiency,
  gpu: (sample) => sample.gpu?.utilization,
  cpuTemp: (sample) => sample.thermal?.cpuC,
  gpuTemp: (sample) => sample.thermal?.gpuC,
  fan: (sample) => (sample.fans === undefined ? undefined : fastestRpm(sample)),
  memoryUsed: (sample) => sample.memory?.usedBytes,
  memApp: (sample) => sample.memory?.appBytes,
  memWired: (sample) => sample.memory?.wiredBytes,
  memCompressed: (sample) => sample.memory?.compressedBytes,
  memCached: (sample) => sample.memory?.cachedBytes,
  swap: (sample) => sample.memory?.swapUsedBytes,
  battery: (sample) => sample.battery?.percent,
  batteryWatts: (sample) => sample.battery?.watts,
  cpuWatts: (sample) => sample.power?.cpuWatts,
  gpuWatts: (sample) => sample.power?.gpuWatts,
  socWatts: (sample) => (sample.power === null || sample.power === undefined ? sample.systemWatts : sample.power.cpuWatts + sample.power.gpuWatts + sample.power.aneWatts),
  netIn: (sample) => sample.network?.inBytesPerSec,
  netOut: (sample) => sample.network?.outBytesPerSec,
  diskRead: (sample) => sample.disk?.readBytesPerSec,
  diskWrite: (sample) => sample.disk?.writeBytesPerSec,
};

/** What a listener can follow: one reading, or the per-core grid. */
type Feed = SeriesKey | "cores";

const SERIES_KEYS = Object.keys(EXTRACTORS).filter((key): key is SeriesKey => key in EXTRACTORS);

export class LiveData {
  readonly latest = new Store<LiveSample | null>(null);
  private readonly buffers = new Map<SeriesKey, RingBuffer>(SERIES_KEYS.map((key) => [key, new RingBuffer(CAPACITY)]));
  private readonly sources = new Map<SeriesKey, SeriesSource>();
  private readonly snapshots = new Map<SeriesKey, ReadonlyArray<number>>();
  private readonly coreBuffers: Array<RingBuffer> = [];
  private coreRows: ReadonlyArray<ReadonlyArray<number>> | null = null;
  private readonly listeners = new Map<Feed, Set<() => void>>();
  private readonly topicCounts = new Map<Topic, number>();
  private stopWatch: (() => void) | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly connection: Connection;

  /** Every core's recent values. The rows are copied once per sample that carries cores, then shared by every reader. */
  readonly cores: GridSource = {
    rows: () => {
      this.coreRows ??= this.coreBuffers.map((buffer) => buffer.toArray());
      return this.coreRows;
    },
    subscribe: (listener) => this.listen("cores", listener),
  };

  /**
   * When the reading in `latest` was taken, on the phone's clock: the moment a live sample landed, or the
   * time a saved one was kept. Screens use it to show old readings as old instead of hiding them.
   */
  readonly readingAt = new Store<number | null>(null);

  constructor(connection: Connection) {
    this.connection = connection;
  }

  /** Shows a reading kept from an earlier run until a live one arrives. Ignored once live data flows. */
  restore(sample: LiveSample, at: number): void {
    if (this.latest.get() !== null) return;
    this.latest.set(sample);
    // A clock that moved back must not make a kept reading look newer than this launch, and so live.
    this.readingAt.set(Math.min(at, Date.now()));
    this.fromSaved = true;
  }

  // The reading on screen came from `restore`; the first live sample replaces it instead of merging into it.
  private fromSaved = false;

  /** One reading's recent values. Its listeners wake only for samples that carry that reading. */
  series(key: SeriesKey): SeriesSource {
    const existing = this.sources.get(key);
    if (existing !== undefined) return existing;
    const buffer = this.buffers.get(key) ?? new RingBuffer(CAPACITY);
    const source: SeriesSource = {
      values: () => {
        const cached = this.snapshots.get(key);
        if (cached !== undefined) return cached;
        const fresh = buffer.toArray();
        this.snapshots.set(key, fresh);
        return fresh;
      },
      subscribe: (listener) => this.listen(key, listener),
    };
    this.sources.set(key, source);
    return source;
  }

  acquire(topics: ReadonlyArray<Topic>): () => void {
    for (const topic of topics) this.topicCounts.set(topic, (this.topicCounts.get(topic) ?? 0) + 1);
    this.scheduleRestart();
    return () => {
      for (const topic of topics) this.topicCounts.set(topic, Math.max(0, (this.topicCounts.get(topic) ?? 1) - 1));
      this.scheduleRestart();
    };
  }

  dispose(): void {
    this.stopWatch?.();
    if (this.restartTimer !== null) clearTimeout(this.restartTimer);
  }

  private listen(feed: Feed, listener: () => void): () => void {
    const set = this.listeners.get(feed) ?? new Set<() => void>();
    this.listeners.set(feed, set);
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  private scheduleRestart(): void {
    if (this.restartTimer !== null) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => this.restart(), 60);
  }

  private currentTopics(): Array<Topic> {
    return [...this.topicCounts.entries()].filter(([, count]) => count > 0).map(([topic]) => topic).sort();
  }

  private activeKey = "";

  private restart(): void {
    const topics = this.currentTopics();
    const key = topics.join(",");
    if (key === this.activeKey) return;
    this.activeKey = key;
    this.stopWatch?.();
    this.stopWatch = null;
    if (topics.length === 0) return;
    this.stopWatch = this.connection.watch(
      (client) => client["stats.live"]({ topics }),
      (sample) => this.ingest(sample),
    );
  }

  /** When the phone last received a live sample (its own clock), or 0. */
  receivedAt = 0;

  ingest(sample: LiveSample): void {
    this.receivedAt = Date.now();
    const changed: Array<Feed> = [];
    for (const key of SERIES_KEYS) {
      const value = EXTRACTORS[key](sample);
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      this.buffers.get(key)?.push(value);
      this.snapshots.delete(key);
      changed.push(key);
    }
    const perCore = sample.cpu?.perCore ?? [];
    perCore.forEach((core, index) => {
      const buffer = this.coreBuffers[index] ?? new RingBuffer(CAPACITY);
      this.coreBuffers[index] = buffer;
      buffer.push(core.percent);
    });
    // A CPU reading with fewer per-core values (or none) drops the lines it no longer carries instead of drawing them on.
    const coresGone = sample.cpu !== undefined && this.coreBuffers.length > perCore.length;
    if (coresGone) this.coreBuffers.length = perCore.length;
    if (perCore.length > 0 || coresGone) {
      this.coreRows = null;
      changed.push("cores");
    }
    this.latest.update((previous) => (previous === null || this.fromSaved ? sample : { ...previous, ...sample }));
    this.fromSaved = false;
    this.readingAt.set(this.receivedAt);
    for (const feed of changed) for (const listener of this.listeners.get(feed) ?? []) listener();
  }
}
