import type { Clip, ClipKind, DeviceId } from "@vitals/contracts";
import { type ByteUnit, byteParts, formatBytes } from "@vitals/shared";

/** One word per kind, for sheet titles and fallbacks. */
export const KIND_NAME: Readonly<Record<ClipKind, string>> = { text: "Text", link: "Link", image: "Image", file: "File", folder: "Folder" };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Terminal apps whose copies read as commands, shown in mono. */
const TERMINALS: ReadonlySet<string> = new Set(["Terminal", "iTerm2", "Ghostty", "Warp", "kitty", "Alacritty", "WezTerm", "Hyper", "Tabby"]);

/** What a row shows: links without the scheme, text on one line, files by name. */
export const clipTitle = (clip: Clip): string => {
  if (clip.kind === "text" || clip.kind === "link") return (clip.text ?? "").replace(/^https?:\/\//, "").replace(/\s+/g, " ").trim() || KIND_NAME[clip.kind];
  return clip.name ?? KIND_NAME[clip.kind];
};

/** A one-line copy from a terminal is a command. */
export const isCommand = (clip: Clip): boolean => clip.kind === "text" && clip.source !== null && TERMINALS.has(clip.source) && !(clip.text ?? "").includes("\n");

/** Size as the Mac reports it. Folders are zipped on the first download, so their size shows up after that. */
export const clipSize = (clip: Clip): string | null => {
  if (clip.kind === "folder") {
    const files = clip.files === null ? null : `${String(clip.files)} ${clip.files === 1 ? "file" : "files"}`;
    const zip = clip.bytes > 0 ? `${formatBytes(clip.bytes)} as zip` : null;
    return [files, zip].filter((part) => part !== null).join(" · ") || null;
  }
  return clip.kind === "image" || clip.kind === "file" ? (clip.bytes > 0 ? formatBytes(clip.bytes) : null) : null;
};

/** "Just now", "5 min ago", "2 h ago", "Yesterday", then a date. */
export const clipAge = (at: number, now: number): string => {
  const gap = Math.max(0, now - at);
  if (gap < MINUTE) return "Just now";
  if (gap < HOUR) return `${String(Math.floor(gap / MINUTE))} min ago`;
  if (isSameDay(at, now)) return `${String(Math.floor(gap / HOUR))} h ago`;
  if (isSameDay(at, now - 24 * HOUR)) return "Yesterday";
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });
};

export const isSameDay = (left: number, right: number): boolean => new Date(left).toDateString() === new Date(right).toDateString();

/** The age mid-line, after a "·" or a word: "just now", "5 min ago", "yesterday", "Dec 3". */
export const inlineAge = (at: number, now: number): string => {
  const age = clipAge(at, now);
  return age === "Just now" || age === "Yesterday" ? age.toLowerCase() : age;
};

/**
 * Meta parts joined with "·", the age last: lowercase after another part ("1.8 MB · just now"), capitalized when it
 * stands alone ("Just now").
 */
export const metaLine = (parts: ReadonlyArray<string | null>, at: number, now: number): string => {
  const shown = parts.filter((part): part is string => part !== null && part !== "");
  return shown.length === 0 ? clipAge(at, now) : [...shown, inlineAge(at, now)].join(" · ");
};

/** Who made the clip. `here` names this device: "this phone" in the app, "this browser" on the web. */
export const clipWho = (clip: Clip, me: DeviceId, here = "this phone"): string | null =>
  clip.deviceId === null ? clip.source : clip.deviceId === me ? `From ${here}` : clip.source;

/** "Safari · 1.8 MB · 5 min ago". `lead` goes first, as "Sent" does on the phone's own clips. */
export const clipMeta = (clip: Clip, me: DeviceId, now: number, here?: string, lead: string | null = null): string => metaLine([lead, clipWho(clip, me, here), clipSize(clip)], clip.at, now);

/** A name to save the clip's bytes under. Folders arrive as a zip. */
export const fileNameOf = (clip: Clip): string => {
  const name = clip.name ?? `${KIND_NAME[clip.kind]} ${new Date(clip.at).toISOString().slice(0, 10)}`;
  return clip.kind === "folder" && !name.endsWith(".zip") ? `${name}.zip` : name;
};

/** A typed or pasted string is a link when it is one http(s) URL and nothing else. */
export const isLink = (text: string): boolean => /^https?:\/\/\S+$/.test(text.trim());

const EXPONENT: Readonly<Record<ByteUnit, number>> = { B: 0, KB: 1, MB: 2, GB: 3, TB: 4 };

/**
 * "3.1 of 7.9 MB · 39%": the total as sizes read, what's done in the same unit with one fixed decimal so it never
 * jumps in width, and the share done. From 100 of a unit up both are whole: "342 of 400 MB". Just what's done while
 * the total is unknown. `percent: false` leaves the share off ("342 of 400 MB"), for a transfer that sits still or
 * can't be confirmed while the Mac is away.
 */
export const formatAmount = (done: number, total: number, percent = true): string => {
  if (!Number.isFinite(total) || total <= 0) return formatBytes(done);
  const whole = byteParts(total);
  const exponent = EXPONENT[whole.unit];
  const unit = 1024 ** exponent;
  const part = Math.max(0, Math.min(done, total));
  const amount = `${(part / unit).toFixed(exponent === 0 || Number((total / unit).toFixed(1)) >= 100 ? 0 : 1)} of ${whole.value} ${whole.unit}`;
  return percent ? `${amount} · ${String(Math.floor((part / total) * 100))}%` : amount;
};

/** How much of a transfer was done at one moment. */
export interface Sample {
  readonly at: number;
  readonly done: number;
}

/** How far back a transfer's rate looks. */
export const RATE_SPAN_MS = 5000;
const MIN_SPAN_MS = 4000;
const MIN_SAMPLES = 4;
const STALE_MS = 3000;

/** Bytes per millisecond between two samples, or null when no time passed between them. */
const rateBetween = (from: Sample, to: Sample): number | null => (to.at > from.at ? (to.done - from.done) / (to.at - from.at) : null);

/**
 * "about 2 min left", from a transfer's own samples over about the last 5 s, oldest first. Null until that rate is
 * steady: fewer than 4 samples or under 4 s of them, the newest over 3 s old at `now`, nothing moved or nothing left, or one half of
 * the span moving at under half the speed of the other.
 */
export const timeLeft = (samples: ReadonlyArray<Sample>, total: number, now: number): string | null => {
  const last = samples.at(-1);
  if (last === undefined || now - last.at > STALE_MS || last.done >= total) return null;
  const recent = samples.filter((sample) => last.at - sample.at <= RATE_SPAN_MS);
  const first = recent[0];
  const middle = recent[Math.floor(recent.length / 2)];
  if (first === undefined || middle === undefined || recent.length < MIN_SAMPLES || last.at - first.at < MIN_SPAN_MS) return null;
  const early = rateBetween(first, middle);
  const late = rateBetween(middle, last);
  if (early === null || late === null || early <= 0 || late <= 0 || Math.min(early, late) / Math.max(early, late) < 0.5) return null;
  const seconds = (total - last.done) / ((last.done - first.done) / (last.at - first.at)) / 1000;
  if (seconds < 60) return "under a minute left";
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `about ${String(minutes)} min left` : `about ${String(Math.round(minutes / 60))} h left`;
};
