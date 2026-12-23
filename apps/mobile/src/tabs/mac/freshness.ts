import type { Freshness } from "@vitals/app/state/useVitals.ts";
import { isSameDay } from "@vitals/app/features/clips/format.ts";
import { formatClock, formatDateTime } from "@vitals/shared";

/** The clock time today, with the date before that ("Dec 19, 6:08 AM"), so yesterday's never reads as today's. */
const clockOn = (at: number, now: number): string => (isSameDay(at, now) ? formatClock(at) : formatDateTime(at));

/** "just now", "2 min ago", or when it was once it's an hour old: an age as it reads after a "·". */
export const ago = (at: number, now: number): string => {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  return minutes < 60 ? `${String(minutes)} min ago` : clockOn(at, now);
};

/** Whether a reading is shown at all: live, or kept from the last half hour in grey. Older than that shows `--`. */
export const shows = (freshness: Freshness): boolean => freshness.kind === "live" || freshness.kind === "saved";

/** The grey line under a kept reading: "Last reading · 2 min ago". Nothing while it's live or when there is none. */
export const keptLine = (freshness: Freshness, now: number): string | null => {
  switch (freshness.kind) {
    case "saved":
      return `Last reading · ${ago(freshness.at, now)}`;
    case "old":
      return `Last seen ${clockOn(freshness.at, now)}`;
    case "live":
    case "none":
      return null;
  }
};
