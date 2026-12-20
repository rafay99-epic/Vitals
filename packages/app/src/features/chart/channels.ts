import type { AlertRuleKind, HistorySeries, LiveSample, Topic } from "@vitals/contracts";
import { formatBytes, formatCelsius, formatPercent, formatRate, formatRpm, formatWatts, groupDigits } from "@vitals/shared";
import { type Channel, type ChannelState, channels } from "@vitals/ui";

import type { SeriesKey } from "../../state/live.ts";
import { bytes, fanLoad, fixed, type Reading } from "../../state/vitals.ts";

export const LIVE_TOPICS: ReadonlyArray<Topic> = ["cpu", "gpu", "thermal", "fans", "memory", "battery", "power", "network", "disk"];

const GB = 1024 ** 3;

const FULL_BYTES = 10 * GB;

export const diskFull = (sample: LiveSample | null): boolean => {
  const disk = sample?.disk;
  if (disk?.freeBytes === undefined || disk.totalBytes === undefined) return false;
  return disk.freeBytes < Math.min(FULL_BYTES, disk.totalBytes * 0.05);
};

/**
 * The chip's rails (CPU, GPU and Neural Engine), else the SMC's whole-Mac figure: the same rule as the live trace
 * and the logged history, so the number and its chart always measure the same thing.
 */
const powerWatts = (sample: LiveSample | null): number | null => {
  if (sample?.power !== undefined && sample.power !== null) return sample.power.cpuWatts + sample.power.gpuWatts + sample.power.aneWatts;
  return sample?.systemWatts ?? null;
};

/** Whether the Mac reports its chip rails, so the Power reading is the chip's draw rather than the whole Mac's. */
export const hasRails = (sample: LiveSample | null): boolean => sample?.power !== undefined && sample.power !== null;

/** Under the Power reading: what it measures, and the whole Mac's draw beside the chip's when the Mac reports both. */
const powerContext = (sample: LiveSample | null): string => {
  if (!hasRails(sample)) return "Whole Mac";
  const system = sample?.systemWatts;
  return system === undefined ? "Chip power" : `Chip power · whole Mac ${formatWatts(system, "fixed")}`;
};

export interface PairDef {
  readonly series: SeriesKey;
  readonly history: HistorySeries;
  readonly reading: (sample: LiveSample | null) => Reading;
  readonly label: string;
  /** What the main reading is beside this one, after its unit on the reading's screen: "MB/s down" over "MB/s up". */
  readonly main: string;
}

export interface ChannelDef {
  /** What the phone calls it: the tile on the Mac tab, and the title of its screen unless `screen` names it. */
  readonly label: string;
  /** The screen's title when the tile's short word would say too little there. */
  readonly screen?: string;
  readonly series: SeriesKey;
  readonly topics: ReadonlyArray<Topic>;
  readonly reading: (sample: LiveSample | null) => Reading;
  readonly min: number;
  readonly max: number | null;
  readonly history: HistorySeries;
  readonly historyFormat: (value: number) => string;
  readonly floor: number;
  readonly ceiling: number | undefined;
  readonly elevated: (sample: LiveSample | null) => boolean;
  readonly rules: ReadonlyArray<AlertRuleKind>;
  /** The grey line under the reading's big number, from the same sample. */
  readonly context: (sample: LiveSample | null) => string;
  readonly pair?: PairDef;
}

/** A live rate keeps its decimal, so it never jumps between "3 MB/s" and "5.1 MB/s". */
const rate = (value: number | null | undefined): Reading => {
  const parts = bytes(value, 1, "fixed");
  return { value: parts.value, unit: parts.unit === "" ? "" : `${parts.unit}/s` };
};

/** The fastest fan: what the Fans reading shows when the Mac has several. */
const fastestRpm = (sample: LiveSample | null): number | null => {
  const fans = sample?.fans ?? [];
  return fans.length === 0 ? null : Math.max(...fans.map((fan) => fan.rpm));
};

const percent = (value: number | null | undefined): Reading => ({ value: fixed(value), unit: value === null || value === undefined ? "" : "%" });

export const CHANNELS: Record<Channel, ChannelDef> = {
  pulse: {
    label: "CPU",
    series: "cpu",
    topics: ["cpu"],
    reading: (sample) => percent(sample?.cpu?.overall),
    min: 0,
    max: 100,
    history: "cpu",
    historyFormat: (value) => formatPercent(value),
    floor: 0,
    ceiling: 100,
    elevated: (sample) => (sample?.cpu?.overall ?? 0) > 75,
    rules: ["cpuSaturated"],
    context: () => "Load across every core",
  },
  press: {
    label: "Memory",
    series: "memoryUsed",
    topics: ["memory"],
    reading: (sample) => ({ value: fixed(sample?.memory === undefined ? null : sample.memory.usedBytes / GB, 1), unit: sample?.memory === undefined ? "" : `of ${String(Math.round(sample.memory.totalBytes / GB))} GB` }),
    min: 0,
    max: null,
    history: "memoryUsedGb",
    historyFormat: (value) => (value <= 0 ? "0 GB" : formatBytes(value * GB)),
    floor: 0,
    ceiling: undefined,
    elevated: (sample) => sample?.memory?.pressure === "warning" || sample?.memory?.pressure === "critical",
    rules: ["memoryPressure", "swapGrowth", "emulatorStack"],
    context: () => "Memory in use",
  },
  temp: {
    label: "Temperature",
    series: "cpuTemp",
    topics: ["thermal"],
    reading: (sample) => ({ value: fixed(sample?.thermal?.cpuC), unit: typeof sample?.thermal?.cpuC === "number" ? "°C" : "" }),
    min: 20,
    max: 110,
    history: "cpuTemp",
    historyFormat: (value) => formatCelsius(value),
    floor: 20,
    ceiling: undefined,
    elevated: (sample) => sample?.thermal?.state === "serious" || sample?.thermal?.state === "critical",
    rules: ["thermal", "overheat"],
    context: () => "CPU temperature",
  },
  resp: {
    label: "Fans",
    series: "fan",
    topics: ["fans"],
    reading: (sample) => ({ value: groupDigits(fixed(fastestRpm(sample))), unit: fastestRpm(sample) === null ? "" : "rpm" }),
    min: 0,
    max: null,
    history: "fanRpm",
    historyFormat: (value) => formatRpm(value),
    floor: 0,
    ceiling: undefined,
    elevated: (sample) => fanLoad(sample) > 0.8,
    rules: [],
    context: (sample) => ((sample?.fans?.length ?? 0) > 1 ? "Fastest fan" : "Fan speed"),
  },
  oxy: {
    label: "Battery",
    series: "battery",
    topics: ["battery"],
    reading: (sample) => percent(sample?.battery?.percent),
    min: 0,
    max: 100,
    history: "battery",
    historyFormat: (value) => formatPercent(value),
    floor: 0,
    ceiling: 100,
    elevated: () => false,
    rules: [],
    context: () => "Battery charge",
  },
  eeg: {
    label: "GPU",
    series: "gpu",
    topics: ["gpu", "power", "thermal"],
    reading: (sample) => percent(sample?.gpu?.utilization),
    min: 0,
    max: 100,
    history: "gpu",
    historyFormat: (value) => formatPercent(value),
    floor: 0,
    ceiling: 100,
    elevated: () => false,
    rules: [],
    context: () => "GPU in use",
  },
  drip: {
    label: "Power",
    series: "socWatts",
    topics: ["power", "battery"],
    reading: (sample) => ({ value: fixed(powerWatts(sample), 1), unit: powerWatts(sample) === null ? "" : "W" }),
    min: 0,
    max: null,
    history: "socWatts",
    historyFormat: (value) => formatWatts(value),
    floor: 0,
    ceiling: undefined,
    elevated: () => false,
    rules: [],
    context: powerContext,
  },
  tele: {
    label: "Network",
    series: "netIn",
    topics: ["network"],
    reading: (sample) => rate(sample?.network?.inBytesPerSec),
    min: 0,
    max: null,
    history: "networkIn",
    historyFormat: (value) => formatRate(value),
    floor: 0,
    ceiling: undefined,
    elevated: () => false,
    rules: [],
    context: () => "Down and up",
    pair: { series: "netOut", history: "networkOut", reading: (sample) => rate(sample?.network?.outBytesPerSec), label: "up", main: "down" },
  },
  disk: {
    label: "Disk speed",
    screen: "Disk activity",
    series: "diskRead",
    topics: ["disk"],
    reading: (sample) => rate(sample?.disk?.readBytesPerSec),
    min: 0,
    max: null,
    history: "diskRead",
    historyFormat: (value) => formatRate(value),
    floor: 0,
    ceiling: undefined,
    elevated: (sample) => diskFull(sample),
    rules: [],
    context: () => "Read and write",
    pair: { series: "diskWrite", history: "diskWrite", reading: (sample) => rate(sample?.disk?.writeBytesPerSec), label: "write", main: "read" },
  },
};

export const CHART_FULL: ReadonlyArray<Channel> = ["pulse", "press", "temp", "resp", "oxy"];
export const CHART_COMPACT: ReadonlyArray<Channel> = ["eeg", "drip", "tele", "disk"];

export const isChannel = (value: string): value is Channel => Object.hasOwn(channels, value);

export const titleOf = (channel: Channel): string => {
  const tag = channels[channel].tag;
  return `${tag.slice(0, 1)}${tag.slice(1).toLowerCase()}.`;
};

export type LiveState = "waiting" | "normal" | "elevated";

const liveStateOf = (channel: Channel) => (sample: LiveSample | null): LiveState => {
  if (sample === null || CHANNELS[channel].reading(sample).value === "--") return "waiting";
  return CHANNELS[channel].elevated(sample) ? "elevated" : "normal";
};

export const LIVE_STATE: Record<Channel, (sample: LiveSample | null) => LiveState> = {
  pulse: liveStateOf("pulse"),
  press: liveStateOf("press"),
  temp: liveStateOf("temp"),
  resp: liveStateOf("resp"),
  oxy: liveStateOf("oxy"),
  eeg: liveStateOf("eeg"),
  drip: liveStateOf("drip"),
  tele: liveStateOf("tele"),
  disk: liveStateOf("disk"),
};

export const rowState = (live: LiveState, alarmed: boolean, signal: boolean): ChannelState => {
  if (!signal) return "flat";
  if (live === "waiting") return "waiting";
  return alarmed ? "alarm" : live;
};

