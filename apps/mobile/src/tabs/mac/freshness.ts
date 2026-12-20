import type { Freshness } from "@vitals/app/state/useVitals.ts";
import { formatClock } from "@vitals/shared";

/** "just now", "2 min ago", or the clock time once it's an hour old: an age as it reads after a "·". */
export const ago = (at: number, now: number): string => {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  return minutes < 60 ? `${String(minutes)} min ago` : formatClock(at);
};

/** Whether a reading is shown at all: live, or kept from the last half hour in grey. Older than that shows `--`. */
export const shows = (freshness: Freshness): boolean => freshness.kind === "live" || freshness.kind === "saved";

/** The grey line under a kept reading: "Last reading · 2 min ago". Nothing while it's live or when there is none. */
export const keptLine = (freshness: Freshness, now: number): string | null => {
  switch (freshness.kind) {
    case "saved":
      return `Last reading · ${ago(freshness.at, now)}`;
    case "old":
      return `Last seen ${formatClock(freshness.at)}`;
    case "live":
    case "none":
      return null;
  }
};
