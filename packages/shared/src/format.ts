const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export type ByteUnit = (typeof BYTE_UNITS)[number];

/** A number as sizes read: whole from 100 up, else up to `digits` decimals, never a trailing ".0" ("820", "3.1", "12"). */
const scaled = (value: number, digits: number): string => {
  const text = value.toFixed(value >= 100 ? 0 : digits);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
};

/** A positive byte count in its unit: `{ value: "3.1", unit: "GB" }`. Callers handle zero and missing values. */
export const byteParts = (bytes: number, digits = 1): { readonly value: string; readonly unit: ByteUnit } => {
  const exponent = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1));
  return { value: scaled(bytes / 1024 ** exponent, exponent === 0 ? 0 : digits), unit: BYTE_UNITS[exponent] ?? "B" };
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

export const formatCelsius = (value: number | null): string => (value === null ? "--" : `${Math.round(value)}°C`);

export const formatWatts = (value: number | null): string =>
  value === null ? "--" : `${value.toFixed(value < 10 ? 1 : 0)} W`;

export const formatRpm = (value: number | null): string => (value === null ? "--" : `${Math.round(value)} rpm`);

export const formatClock = (epochMs: number): string =>
  new Date(epochMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export const formatDateTime = (epochMs: number): string =>
  new Date(epochMs).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
