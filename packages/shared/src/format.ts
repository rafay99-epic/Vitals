const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export type ByteUnit = (typeof BYTE_UNITS)[number];

/**
 * How a number keeps its decimals. `trim` (sizes, scale labels) drops a trailing ".0": "820", "3.1", "12".
 * `fixed` (live readings) always shows them, so a number that changes every second never jumps width: "3.0", "5.1".
 */
export type Precision = "trim" | "fixed";

/** A number as sizes read: whole from 100 up, else `digits` decimals, trimmed or fixed. */
const scaled = (value: number, digits: number, precision: Precision): string => {
  const text = value.toFixed(value >= 100 ? 0 : digits);
  return precision === "fixed" || !text.includes(".") ? text : text.replace(/\.?0+$/, "");
};

/** A positive byte count in its unit: `{ value: "3.1", unit: "GB" }`. Callers handle zero and missing values. */
export const byteParts = (bytes: number, digits = 1, precision: Precision = "trim"): { readonly value: string; readonly unit: ByteUnit } => {
  const exponent = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1));
  return { value: scaled(bytes / 1024 ** exponent, exponent === 0 ? 0 : digits, precision), unit: BYTE_UNITS[exponent] ?? "B" };
};

/** "820 MB", "3.1 GB", "0 B" for nothing or junk. */
export const formatBytes = (bytes: number, digits = 1): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const parts = byteParts(bytes, digits);
  return `${parts.value} ${parts.unit}`;
};

export const formatRate = (bytesPerSec: number): string => `${formatBytes(bytesPerSec)}/s`;

export const formatPercent = (value: number | null, digits = 0): string =>
  value === null ? "--" : `${value.toFixed(digits)}%`;

/**
 * A process's CPU as a share of the whole Mac, the scale the CPU reading uses. macOS counts 100% per core, so 219%
 * on 10 cores reads "22%". Busy but under half a percent reads "<1%", never a misleading "0%".
 */
export const formatCpuShare = (perCorePercent: number, cores: number): string => {
  const share = cores > 0 ? perCorePercent / cores : perCorePercent;
  return share > 0 && share < 0.5 ? "<1%" : `${String(Math.round(share))}%`;
};

/** "69 °C": the one way a temperature reads. */
export const formatCelsius = (value: number | null): string => (value === null ? "--" : `${String(Math.round(value))} °C`);

/** "0 W", "4.2 W", "12 W" for a scale; `fixed` for a live value, one decimal always: "4.0 W", "12.5 W". */
export const formatWatts = (value: number | null, precision: Precision = "trim"): string => {
  if (value === null) return "--";
  return `${precision === "fixed" ? value.toFixed(1) : scaled(value, value < 10 ? 1 : 0, "trim")} W`;
};

/** A round trip: "17 ms" under a second, "7.8 s" from there. */
export const formatLatency = (ms: number): string => (ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

/**
 * A number's whole part in groups of three: "2413" reads "2,413", "−1234.5" reads "−1,234.5". Numbers under 1000,
 * the decimal part, and text that isn't a number ("--") stay as they are. Set by hand, not by locale, so every
 * engine reads it alike.
 */
export const groupDigits = (text: string): string => text.replace(/\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ","));

export const formatRpm = (value: number | null): string => (value === null ? "--" : `${groupDigits(String(Math.round(value)))} rpm`);

/** "5:24 AM", or with `"second"` "5:24:07 AM", to tell apart things that happened in the same minute. */
export const formatClock = (epochMs: number, precision: "minute" | "second" = "minute"): string =>
  new Date(epochMs).toLocaleTimeString([], precision === "second" ? { hour: "numeric", minute: "2-digit", second: "2-digit" } : { hour: "numeric", minute: "2-digit" });

export const formatDateTime = (epochMs: number): string =>
  new Date(epochMs).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * "Today 6:08 AM", "Yesterday 9:14 PM", or "Dec 19, 6:08 AM": when something happened, as close as the day allows.
 * Lowercase it mid-sentence ("Paired today 6:08 AM").
 */
export const formatWhen = (epochMs: number, now: number): string => {
  const day = (ms: number): number => {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  const days = Math.round((day(now) - day(epochMs)) / 86_400_000);
  if (days === 0) return `Today ${formatClock(epochMs)}`;
  if (days === 1) return `Yesterday ${formatClock(epochMs)}`;
  return formatDateTime(epochMs);
};

/** "45 min", "3 h", "3 h 10 min": a span of minutes as it reads. */
export const formatMinutes = (minutes: number): string => {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${String(rest)} min`;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
};
