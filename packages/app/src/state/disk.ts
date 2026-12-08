import { type DiskCategory, type DiskCategoryId, DiskReport } from "@vitals/contracts";
import * as Schema from "effect/Schema";

import { clipAge } from "../features/clips/format.ts";
import { bytes } from "./vitals.ts";

export const DISK_LABELS: Record<DiskCategoryId, string> = {
  applications: "Applications",
  documents: "Documents",
  developer: "Developer",
  downloads: "Downloads",
  photos: "Photos and Pictures",
  mail: "Mail and Messages",
  caches: "Caches and logs",
  system: "macOS and system",
  other: "Everything else",
};

/** The phone asks for a new sizing when it opens Disk on one older than this. */
export const RESIZE_AFTER_MS = 24 * 3_600_000;

export const PRIVACY_HELP = "Allow it in System Settings › Privacy & Security.";

/** A size as the screens show it: "74 GB", or `--` when there is none. */
export const sizeText = (value: number | null): string => {
  const reading = bytes(value, 0);
  return reading.unit === "" ? reading.value : `${reading.value} ${reading.unit}`;
};

const listed = (names: ReadonlyArray<string>): string =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

const rank = (category: DiskCategory): number => (category.id === "other" ? -2 : (category.bytes ?? -1));

/**
 * The rows in the order they show. While the Mac sizes they keep its fixed order, so nothing jumps
 * as sizes land; once it's done they sort once, biggest first, with Everything else always last.
 */
export const diskRows = (report: DiskReport): ReadonlyArray<DiskCategory> =>
  report.sizing === null ? [...report.categories].sort((left, right) => rank(right) - rank(left)) : report.categories;

/** A category opens its breakdown when it has one: folders, or folders macOS kept Vitals out of. */
export const opensBreakdown = (category: DiskCategory): boolean =>
  category.id !== "system" && (category.items.length > 0 || category.unreadable.length > 0);

/** The grey line under a row. It never shows a size the Mac didn't measure. */
export const diskDetail = (category: DiskCategory, sizing: boolean): string => {
  const { bytes: size, items, unreadable } = category;
  if (category.id === "system") return "Can't be removed";
  if (category.id === "other") return unreadable.length > 0 ? "Folders Vitals doesn't sort yet or can't read" : "Folders Vitals doesn't sort yet";
  if (size === null && unreadable.length > 0) return `Vitals can't read ${listed(unreadable)}. ${PRIVACY_HELP}`;
  if (size === null) return sizing ? "Sizing" : "Not sized yet";
  if (category.id === "caches") return "Safe to clean. Open Cleanup in Vitals on your Mac.";
  const top = items
    .filter((item) => item.name !== "Everything else")
    .slice(0, 3)
    .map((item) => `${item.name} ${sizeText(item.bytes)}`)
    .join(" · ");
  const shown = top === "" ? "Empty" : top;
  return unreadable.length > 0 ? `${shown} · Can't read ${listed(unreadable)}` : shown;
};

/** How full a row's meter is: its size against the biggest row's, 0 when either is unknown. */
export const meterOf = (value: number | null, biggest: number): number => (value === null || biggest <= 0 ? 0 : Math.min(1, value / biggest));

export const biggestOf = (values: ReadonlyArray<number | null>): number => Math.max(0, ...values.map((value) => value ?? 0));

/** True when opening Disk should ask the Mac to size now: never sized, or the last sizing is over a day old. */
export const needsSizing = (report: DiskReport | null, now: number): boolean =>
  report === null || (report.sizing === null && (report.sizedAt === null || now - report.sizedAt > RESIZE_AFTER_MS));

/** "12 min ago", "just now", "yesterday", "Dec 3". */
export const sizedAgo = (at: number, now: number): string => {
  const age = clipAge(at, now);
  if (age === "now") return "just now";
  if (age === "Yesterday") return "yesterday";
  return /^\d+ (min|h)$/.test(age) ? `${age} ago` : age;
};

/** The last report this phone saw for one pairing (`owner` is this phone's device id in it), and the Mac's name then. */
export const SavedDisk = Schema.Struct({ owner: Schema.String, mac: Schema.NullOr(Schema.String), report: DiskReport });
export type SavedDisk = typeof SavedDisk.Type;

const decodeSavedDisk = Schema.decodeUnknownOption(Schema.fromJsonString(SavedDisk));

/** The report with no sizing in progress: what a sizing the phone can't follow any more leaves behind. */
export const settled = (report: DiskReport): DiskReport => (report.sizing === null ? report : { ...report, sizing: null });

/** A kept report read back from disk. A sizing it was following then is long over, so it comes back settled. */
export const readSavedDisk = (text: string): SavedDisk | null => {
  const saved = decodeSavedDisk(text);
  return saved._tag === "Some" ? { ...saved.value, report: settled(saved.value.report) } : null;
};

/**
 * Whether `next` is worth writing to disk over `previous`: only a finished report, and only when it is
 * new (another pairing, Mac name or sizing). Polls during a sizing update the screen, not the file.
 */
export const worthKeeping = (previous: SavedDisk | null, next: SavedDisk): boolean =>
  next.report.sizing === null &&
  (previous === null || previous.owner !== next.owner || previous.mac !== next.mac || previous.report.sizedAt !== next.report.sizedAt);
