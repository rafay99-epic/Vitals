import type { ConnectionState } from "@vitals/client-runtime";
import { type Alert, type AlertRuleKind, type LiveSample, type OutdatedSide, outdatedSide } from "@vitals/contracts";
import { byteParts, formatLatency, type Precision, routeWord } from "@vitals/shared";
import type { LinkTone, Tone } from "@vitals/ui";

export interface Word {
  readonly word: string;
  readonly tone: Tone;
}

const WORDS = {
  resting: { word: "Resting.", tone: "ink" },
  elevated: { word: "Elevated.", tone: "temp" },
  racing: { word: "Racing.", tone: "press" },
  breathing: { word: "Breathing hard.", tone: "resp" },
  pressure: { word: "Pressure rising.", tone: "press" },
  fever: { word: "Fever.", tone: "temp" },
  noSignal: { word: "No signal.", tone: "mute" },
  asleep: { word: "Asleep.", tone: "dim" },
  calmed: { word: "Calmed.", tone: "pulse" },
} as const satisfies Record<string, Word>;

const ALARM_WORD: Record<AlertRuleKind, string> = {
  memoryPressure: "Pressure high.",
  swapGrowth: "Memory on disk climbing.",
  cpuSaturated: "Racing.",
  agentOverload: "Agents crowding.",
  emulatorStack: "Emulators short on memory.",
  thermal: "Fever.",
  overheat: "Running hot.",
};

const FAN_HARD = 0.8;

export const fanLoad = (sample: LiveSample | null): number =>
  (sample?.fans ?? []).reduce((load, fan) => Math.max(load, fan.maxRpm > fan.minRpm ? (fan.rpm - fan.minRpm) / (fan.maxRpm - fan.minRpm) : 0), 0);

const HOT = new Set(["serious", "critical"]);
const TIGHT = new Set(["warning", "critical"]);

export const sampleWord = (sample: LiveSample | null): Word => {
  if (sample === null) return WORDS.resting;
  if (HOT.has(sample.thermal?.state ?? "")) return WORDS.fever;
  if (TIGHT.has(sample.memory?.pressure ?? "")) return WORDS.pressure;
  if (fanLoad(sample) > FAN_HARD) return WORDS.breathing;
  const cpu = sample.cpu?.overall ?? 0;
  if (cpu > 75) return WORDS.racing;
  return cpu >= 45 ? WORDS.elevated : WORDS.resting;
};

export interface WordInput {
  readonly vitals: Word;
  readonly alerts: ReadonlyArray<Alert>;
  readonly signal: boolean;
  readonly asleep: boolean;
  readonly calmed: boolean;
}

export const stateWord = ({ vitals, alerts, signal, asleep, calmed }: WordInput): Word => {
  const alert = alerts.find((a) => a.severity === "critical") ?? alerts[0];
  if (alert !== undefined) return { word: ALARM_WORD[alert.rule], tone: alert.severity === "critical" ? "alarmHigh" : "press" };
  if (!signal) return WORDS.noSignal;
  if (asleep) return WORDS.asleep;
  if (calmed) return WORDS.calmed;
  return vitals;
};

export interface Link {
  readonly label: string;
  readonly tone: LinkTone;
}

const OUT_OF_STEP_LABEL: Record<OutdatedSide, string> = { phone: "Update this app", mac: "Update the Mac", unknown: "Update both apps" };

/** A round trip above this reads as slow. */
const SLOW_MS = 600;

/** The connection as a short label. `baseUrl` is the saved route, so a typed Wi-Fi address reads as Wi-Fi. */
export const linkOf = (state: ConnectionState, baseUrl: string | null = null): Link => {
  switch (state._tag) {
    case "Ready": {
      if (state.hello.mac === null) return { label: "No signal", tone: "off" };
      const route = routeWord(state.route, baseUrl);
      const latency = state.latencyMs === null ? "" : ` · ${formatLatency(state.latencyMs)}`;
      // A slow round trip is a warning whatever the route; otherwise the route keeps its own quiet tone.
      if (state.latencyMs !== null && state.latencyMs > SLOW_MS) return { label: `${route}${latency} · slow`, tone: "warn" };
      return { label: `${route}${latency}`, tone: route === "Wi-Fi" ? "live" : "away" };
    }
    case "Connecting":
      return { label: "Connecting", tone: "quiet" };
    // The words of the phone's reach notice, which also waits for a minute without a reading before it says away.
    case "Backoff":
      return state.attempt >= 4 ? { label: "Away", tone: "quiet" } : { label: "Can't reach", tone: "warn" };
    case "Suspended":
      return { label: "Paused", tone: "quiet" };
    case "Revoked":
      return { label: "Removed", tone: "off" };
    case "Incompatible":
      return { label: OUT_OF_STEP_LABEL[outdatedSide(state.serverProtocol)], tone: "off" };
    case "Idle":
      return { label: "Starting", tone: "quiet" };
  }
};

export const hasSignal = (state: ConnectionState): boolean => state._tag === "Ready" && state.hello.mac !== null;

export interface Reading {
  readonly value: string;
  readonly unit: string;
}

/** Bytes as value and unit, `--` when missing. A live reading passes `fixed` so it keeps its decimal as it changes. */
export const bytes = (value: number | null | undefined, digits = 1, precision: Precision = "trim"): Reading => {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return { value: "--", unit: "" };
  if (value === 0) return { value: "0", unit: "B" };
  return byteParts(value, digits, precision);
};

/** A number with `digits` decimals, `--` when missing. Negatives use a real minus sign, not a hyphen. */
export const fixed = (value: number | null | undefined, digits = 0): string =>
  value === null || value === undefined || !Number.isFinite(value) ? "--" : value.toFixed(digits).replace(/^-/, "\u2212");

/** A live reading this quiet is shown as old. */
const QUIET_MS = 10_000;
/** A kept reading this old is not shown at all. */
const STALE_MS = 30 * 60_000;

export type Freshness =
  | { readonly kind: "live" }
  | { readonly kind: "saved"; readonly at: number }
  | { readonly kind: "old"; readonly at: number }
  | { readonly kind: "none" };

/** How current a reading taken at `at` is as of `now`, given whether it came during the live session. */
export const freshnessOf = (live: boolean, at: number | null, now: number): Freshness => {
  if (at === null) return { kind: "none" };
  if (live && now - at < QUIET_MS) return { kind: "live" };
  return now - at <= STALE_MS ? { kind: "saved", at } : { kind: "old", at };
};
