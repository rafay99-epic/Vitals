import * as Schema from "effect/Schema";

import { EpochMs, NonNegativeInt, PositiveInt } from "./ids.ts";

const Bytes = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * What uses the Mac's disk, in a fixed order. `system` is the startup volume's own space (macOS, its
 * updates, swap), read from the volumes. `other` is what's left of the used space once every other
 * row is sized, so it also holds the folders Vitals couldn't read.
 */
export const DiskCategoryId = Schema.Literals(["applications", "documents", "developer", "downloads", "photos", "mail", "caches", "system", "other"]);
export type DiskCategoryId = typeof DiskCategoryId.Type;

/** One folder or file inside a category, named in plain words. `note` says what it is, when the Mac knows. */
export const DiskItem = Schema.Struct({
  name: Schema.String,
  bytes: Bytes,
  note: Schema.NullOr(Schema.String),
});
export type DiskItem = typeof DiskItem.Type;

/**
 * `bytes` is null until the category is sized, and when nothing in it could be read. It never stands
 * in for an unread folder: `unreadable` names the folders macOS kept Vitals out of, and their space
 * stays in `other`. `items` are the biggest first.
 */
export const DiskCategory = Schema.Struct({
  id: DiskCategoryId,
  bytes: Schema.NullOr(Bytes),
  items: Schema.Array(DiskItem),
  unreadable: Schema.Array(Schema.String),
});
export type DiskCategory = typeof DiskCategory.Type;

/** A sizing in progress: `done` of `total` categories sized so far, counted in the fixed order. */
export const DiskSizing = Schema.Struct({
  startedAt: EpochMs,
  done: NonNegativeInt,
  total: PositiveInt,
});
export type DiskSizing = typeof DiskSizing.Type;

/**
 * The Mac's last sizing of the startup disk. While a new one runs, each category keeps its old size
 * until the new one lands. `sizedAt` is when the last sizing finished (null before the first),
 * `freeBytes` and `totalBytes` the volume when it finished.
 */
export const DiskReport = Schema.Struct({
  sizedAt: Schema.NullOr(EpochMs),
  sizing: Schema.NullOr(DiskSizing),
  freeBytes: Schema.NullOr(Bytes),
  totalBytes: Schema.NullOr(Bytes),
  categories: Schema.Array(DiskCategory),
});
export type DiskReport = typeof DiskReport.Type;
