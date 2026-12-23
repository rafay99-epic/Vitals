import type { Remote } from "@vitals/app/state/remote.ts";
import { dropLabel, type DropLive, type DropTarget, isEnded, isIncoming, isOutgoing, type OutgoingFile, type QueuedSend, type SavedFile, type SendResult } from "@vitals/app/state/drops.ts";
import type { Destination, FsSource } from "@vitals/app/state/files.ts";
import type { DeviceId, Drop, DropId, FsDevice } from "@vitals/contracts";
import { formatAmount, RATE_SPAN_MS, type Sample, timeLeft } from "@vitals/app/features/clips/format.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useSelect, useStore } from "@vitals/app/state/useStore.ts";
import { helloOf, isReady, useConnection, useNow } from "@vitals/app/state/useVitals.ts";
import { Store } from "@vitals/client-runtime";
import { canInstallApps, dropSupported, installApk, openFile } from "@vitals/tailnet/drop";
import { Directory, File } from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect } from "react";
import { Alert, Platform } from "react-native";

import { toast } from "../kit/toast.tsx";
import { type Batch, batchOf, isFile, type PickedFile } from "./clips.ts";

export { canInstallApps };

export const savedTo = Platform.OS === "ios" ? "Files › On My iPhone › Vitals › Received" : "Downloads › Vitals";

export const macFolder = "Downloads › Vitals";

export const keepsGoing = Platform.OS === "ios" ? "Keeps going if you leave Vitals, over Wi-Fi or the Tailscale app" : "Keeps going if you leave Vitals";

/** Under the Transfers lists while something runs. iPhone downloads pause soon after leaving, so it says so there. */
export const transfersNote =
  Platform.OS === "ios" ? "Sending keeps going if you leave Vitals. Getting files pauses about 30 seconds after you leave and picks up when you're back." : "Transfers keep going if you leave Vitals";

export type FileKind = "apk" | "video" | "image" | "doc";

const VIDEO = /\.(mov|mp4|m4v|mkv|webm|avi|3gp)$/i;
const IMAGE = /\.(jpe?g|png|gif|heic|heif|webp|bmp|tiff?|dng)$/i;

export const fileKind = (name: string, mime: string | null): FileKind => {
  if (/\.apk$/i.test(name) || mime === "application/vnd.android.package-archive") return "apk";
  if (mime?.startsWith("video/") === true || VIDEO.test(name)) return "video";
  if (mime?.startsWith("image/") === true || IMAGE.test(name)) return "image";
  return "doc";
};

export const KIND_NAME: Readonly<Record<FileKind, string>> = { apk: "App", video: "Video", image: "Photo", doc: "Document" };

const sizeOf = (uri: string): number => {
  try {
    return new File(uri).size;
  } catch {
    return 0;
  }
};

const outgoingOf = (item: PickedFile): OutgoingFile => ({ uri: item.uri, name: item.name, path: item.path ?? null, size: item.size > 0 ? item.size : sizeOf(item.uri), mime: item.mime });

export type FilesBlock = "oldApp" | "oldMac" | "off" | null;

export const useFilesBlock = (): FilesBlock => {
  const remote = useRemote();
  const hello = useConnection(helloOf);
  const supported = useStore(remote.drops.supported);
  if (!dropSupported) return "oldApp";
  if (hello !== null && hello.drop !== true) return "oldMac";
  if (supported === false) return "off";
  return null;
};

export const BLOCK_NOTE: Readonly<Record<Exclude<FilesBlock, null>, string>> = {
  oldApp: "File transfer needs the latest app",
  oldMac: "Update Vitals on your Mac to send files",
  off: "Files are off for this phone. Turn them on in Vitals on your Mac.",
};

export const sendDrop = (remote: Remote, batch: Batch, target: DropTarget = {}): Promise<SendResult | null> => remote.drops.send(batch.items.filter(isFile).map(outgoingOf), target);

const relayed = new Map<DropId, string>();
const relayQueued = new Map<string, string>();
const followed = new WeakSet<Remote>();

/** Sends picked files through the Mac on to another phone. A send queued offline keeps the phone's name for when it starts. */
export const sendToPhone = async (remote: Remote, batch: Batch, phone: FsDevice): Promise<SendResult | null> => {
  const sent = await remote.drops.send(batch.items.filter(isFile).map(outgoingOf), { relay: phone.deviceId });
  if (sent?._tag === "Started") relayed.set(sent.drop.id, phone.name);
  if (sent?._tag === "Queued") {
    relayQueued.set(sent.queued.id, phone.name);
    if (!followed.has(remote)) {
      followed.add(remote);
      remote.drops.onFlushed((queuedId, drop) => {
        const name = relayQueued.get(queuedId);
        if (name === undefined) return;
        relayQueued.delete(queuedId);
        relayed.set(drop.id, name);
      });
      remote.drops.outbox.subscribe(() => {
        const waiting = new Set(remote.drops.outbox.get().map((queued) => queued.id));
        for (const id of relayQueued.keys()) if (!waiting.has(id)) relayQueued.delete(id);
      });
    }
  }
  return sent;
};

/** The toast for a send: it started, or it waits on this phone until the Mac is back. */
export const sendNote = (sent: SendResult, what: string, where: string): string => (sent._tag === "Started" ? `Sending ${what} to ${where}` : `Can't reach your Mac. ${what} goes when it's back`);

/** The phone a sent drop goes on to after the Mac, or null when it stays on the Mac. */
export const relayedTo = (id: DropId): string | null => relayed.get(id) ?? null;

/** Copies files from `from` to `to` and says so. The originals stay where they are. */
export const transferFiles = async (remote: Remote, from: FsSource, paths: ReadonlyArray<string>, what: string, to: Destination): Promise<void> => {
  if (to._tag === "Here") {
    if (from.device === null) {
      if ((await remote.drops.pull(paths)) !== null) toast.show(`Getting ${what} from your Mac`);
      return;
    }
    const unexpect = remote.drops.expect(from.device);
    const outcome = await remote.files.pull(from.device, paths);
    if (!outcome.ok) unexpect();
    toast.show(outcome.ok ? `${from.name} is sending ${what} here` : outcome.message, { tone: outcome.ok ? "ok" : "bad" });
    return;
  }
  const outcome = await remote.files.transfer(paths, to._tag === "Phone" ? to.device.deviceId : null, from.device ?? undefined);
  toast.show(outcome.ok ? `Sending ${what} to ${to._tag === "Mac" ? "your Mac" : to.device.name}` : outcome.message, { tone: outcome.ok ? "ok" : "bad" });
};

const walk = (folder: Directory, prefix: string): ReadonlyArray<PickedFile> =>
  folder.list().flatMap((entry): ReadonlyArray<PickedFile> => {
    const path = `${prefix}/${entry.name}`;
    if (entry instanceof Directory) return walk(entry, path);
    return [{ kind: fileKind(entry.name, entry.type || null) === "image" ? "image" : "file", uri: entry.uri, name: entry.name, mime: entry.type || null, size: entry.size, path }];
  });

export const pickFolder = async (): Promise<Batch | null> => {
  const folder = await Directory.pickDirectoryAsync().catch(() => null);
  if (folder === null) return null;
  const items = walk(folder, folder.name);
  if (items.length === 0) {
    toast.show("That folder is empty");
    return null;
  }
  const batch = batchOf(items, `${String(items.length)} ${items.length === 1 ? "file" : "files"}, keeps its folders`);
  return { ...batch, label: folder.name, to: "downloads" };
};

export const useDropLive = (id: DropId): DropLive | null => {
  const remote = useRemote();
  const pick = useCallback((live: ReadonlyMap<DropId, DropLive>) => live.get(id) ?? null, [id]);
  return useSelect(remote.drops.live, pick);
};

/** Each running drop's recent `done`, oldest first, so time left comes from that drop's own progress and nothing else. */
const progress = new Store<ReadonlyMap<DropId, ReadonlyArray<Sample>>>(new Map());
const sampled = new WeakSet<Remote>();
const NO_SAMPLES: ReadonlyArray<Sample> = [];

/** Records every drop's `done` each time the engine publishes, keeping a little over the rate's span. A drop that went back (a file started over) starts again. */
const sampleProgress = (remote: Remote): void => {
  if (sampled.has(remote)) return;
  sampled.add(remote);
  remote.drops.live.subscribe(() => {
    const at = Date.now();
    const before = progress.get();
    const next = new Map<DropId, ReadonlyArray<Sample>>();
    for (const [id, live] of remote.drops.live.get()) {
      const kept = (before.get(id) ?? NO_SAMPLES).filter((sample) => at - sample.at <= RATE_SPAN_MS + 1000);
      const last = kept.at(-1);
      next.set(id, last !== undefined && live.done < last.done ? [{ at, done: live.done }] : [...kept, { at, done: live.done }]);
    }
    progress.set(next);
  });
};

/** About how long a drop has left ("about 2 min left"), or null until its own progress is steady. Rechecks each second, so a drop that stops moving loses it. */
export const useTimeLeft = (id: DropId, live: DropLive | null): string | null => {
  const remote = useRemote();
  useEffect(() => sampleProgress(remote), [remote]);
  const pick = useCallback((all: ReadonlyMap<DropId, ReadonlyArray<Sample>>) => all.get(id) ?? NO_SAMPLES, [id]);
  const samples = useSelect(progress, pick);
  const now = useNow(1000);
  return live === null ? null : timeLeft(samples, live.total, now);
};

export const useOnline = (): boolean => useConnection(isReady);

/** An offer to this phone it hasn't answered yet. It waits in the TransferBar, never in the lists. */
export const isOffer = (drop: Drop, me: DeviceId): boolean => drop.state === "asking" && isIncoming(drop, me);

/** This phone's drops that haven't ended, coming in or going out, offers included. */
export const useMyDrops = (): ReadonlyArray<Drop> => {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const mine = useCallback((all: ReadonlyArray<Drop>) => all.filter((drop) => !isEnded(drop) && (isIncoming(drop, me) || isOutgoing(drop, me))), [me]);
  return useSelect(remote.drops.drops, mine);
};

/** Asks before cancelling any transfer, since a cancelled one can't be picked up again. `detail` says what it leaves. */
export const askCancel = (label: string, detail: string, cancel: () => void): void =>
  Alert.alert(`Cancel ${label}?`, detail, [
    { text: "Keep going", style: "cancel" },
    { text: "Cancel transfer", style: "destructive", onPress: cancel },
  ]);

/**
 * What cancelling a drop leaves: where the files that made it stay. Nothing for one incoming file, the phone's own
 * folder for several, the Mac for a send (a relayed send stops there too). Past halfway it leads with what is already
 * across: "265 of 400 MB is already here. Cancelling throws it away." for one incoming file.
 */
const cancelDetail = (drop: Drop, live: DropLive | null, outgoing: boolean): string => {
  const one = drop.files.length === 1;
  if (live !== null && live.total > 0 && live.done * 2 > live.total) {
    const amount = formatAmount(live.done, live.total, false);
    if (outgoing) return `${amount} is sent. Finished files stay on your Mac.`;
    return one ? `${amount} is already here. Cancelling throws it away.` : `${amount} is here. Finished files stay in ${savedTo}.`;
  }
  if (outgoing) return "Files already sent stay on your Mac.";
  return one ? "Nothing is saved yet." : `Files already here stay in ${savedTo}.`;
};

/** Cancel for a drop, saying what it leaves behind. */
export const confirmCancel = (drop: Drop, live: DropLive | null, outgoing: boolean, cancel: () => void): void => askCancel(dropLabel(drop), cancelDetail(drop, live, outgoing), cancel);

/**
 * Paused, or held: the connection is down and the drop has no confirmed route still moving its bytes. A drop the
 * engine can't vouch for counts as held, so nothing offline looks like it moves when it might not.
 */
export const isStopped = (drop: Drop, live: DropLive | null, online: boolean): boolean => drop.state === "paused" || (!online && drop.state === "running" && (live === null || live.stalled || live.route === null));

/** A Pause or Resume the user asked for, and whether the Mac had the drop paused when they asked. */
interface PauseAsk {
  readonly paused: boolean;
  readonly from: boolean;
}

const PAUSE_HOLD_MS = 5000;

/** Asks still waiting on the Mac, shared so the row and the sheet show the same thing. */
const pauseAsks = new Store<ReadonlyMap<DropId, PauseAsk>>(new Map());

const forgetPause = (id: DropId, ask: PauseAsk): void => {
  const current = pauseAsks.get();
  if (current.get(id) !== ask) return;
  const next = new Map(current);
  next.delete(id);
  pauseAsks.set(next);
};

/**
 * Pause and Resume, flipped at once like the kit `Row` switch: `paused` is what the user asked for until the Mac's
 * state moves or 5 s pass, then the Mac's state again. `toggle` asks for the other one.
 */
export const usePause = (drop: Drop): { readonly paused: boolean; readonly toggle: () => void } => {
  const remote = useRemote();
  const reported = drop.state === "paused";
  const pick = useCallback((asks: ReadonlyMap<DropId, PauseAsk>) => asks.get(drop.id) ?? null, [drop.id]);
  const ask = useSelect(pauseAsks, pick);
  const paused = ask !== null && ask.from === reported ? ask.paused : reported;
  const toggle = () => {
    const next: PauseAsk = { paused: !paused, from: reported };
    pauseAsks.set(new Map(pauseAsks.get()).set(drop.id, next));
    setTimeout(() => forgetPause(drop.id, next), PAUSE_HOLD_MS);
    void remote.drops.pause(drop.id, !paused).then((ok) => (ok ? undefined : forgetPause(drop.id, next)));
  };
  return { paused, toggle };
};

/** Why a drop isn't moving. `still` is a drop that got under way and sits still, so its amount stays in front of the reason. */
interface Hold {
  readonly text: string;
  readonly still: boolean;
}

/** A drop held while the Mac can't be reached: it carries on by itself, nothing to do. */
export const HELD = "Waiting for your Mac";

/** Why a drop isn't moving, or null while it moves. The card, the strip and the sheet all say it this way. */
export const holdLine = (drop: Drop, live: DropLive | null, outgoing: boolean, online: boolean): Hold | null => {
  if (drop.state === "paused") return { text: "Paused", still: true };
  if (isStopped(drop, live, online)) return { text: HELD, still: true };
  if (drop.state === "asking") return { text: outgoing ? "Waiting for your Mac to accept" : "Waiting for you to accept", still: false };
  if (drop.state === "waiting") return { text: outgoing ? "Waiting for your Mac" : "Waiting", still: false };
  return null;
};

/**
 * What the Transfers row counts: drops under way each way, drops the user paused, drops held while the Mac can't be
 * reached, and how many of those under way actually move bytes right now (running, not waiting to be accepted).
 */
export interface DropCounts {
  readonly incoming: number;
  readonly outgoing: number;
  readonly paused: number;
  readonly held: number;
  readonly moving: number;
}

/** Counts `drops` by whether they move, waking only when a count changes rather than on every progress tick. */
export const useDropCounts = (drops: ReadonlyArray<Drop>, me: DeviceId): DropCounts => {
  const remote = useRemote();
  const online = useOnline();
  const count = useCallback(
    (live: ReadonlyMap<DropId, DropLive>): DropCounts => {
      const going = drops.filter((drop) => !isStopped(drop, live.get(drop.id) ?? null, online));
      const incoming = going.filter((drop) => !isOutgoing(drop, me)).length;
      const paused = drops.filter((drop) => drop.state === "paused").length;
      return { incoming, outgoing: going.length - incoming, paused, held: drops.length - going.length - paused, moving: going.filter((drop) => drop.state === "running").length };
    },
    [drops, me, online],
  );
  return useSelect(remote.drops.live, count);
};

const QUEUED_LINE = "Queued · goes when your Mac is back";

/** The queued line, or the Mac's reason when it turned the send down; it's offered again either way. */
export const queuedLine = (queued: QueuedSend): string => (queued.refused === undefined ? QUEUED_LINE : `Your Mac said: ${queued.refused.replace(/\.$/, "")}. Trying again later.`);

export const queuedLabel = (queued: QueuedSend): string => (queued.files.length === 1 ? (queued.files[0]?.name ?? "1 file") : `${String(queued.files.length)} files`);

/** Asks before taking a send off the queue, like Cancel does: a removed send is gone. */
export const confirmUnqueue = (queued: QueuedSend, remove: () => void): void =>
  Alert.alert(`Remove ${queuedLabel(queued)} from the queue?`, "It won't be sent.", [
    { text: "Keep it", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: remove },
  ]);

/** One part of a progress line with no-break spaces, so the line only wraps between parts, at " · ". */
const glued = (part: string): string => part.replace(/ /g, "\u00A0");

/** A drop's amount with a word after it, or just the word while nothing is known yet: "109 of 400 MB · Paused". */
const amountThen = (live: DropLive | null, word: string): string => (live !== null && live.total > 0 ? `${glued(formatAmount(live.done, live.total, false))} · ${glued(word)}` : word);

/** A drop's progress line in two parts: how far it got, and about how long it has left, or null. */
export interface LiveParts {
  readonly head: string;
  readonly left: string | null;
}

/**
 * How far a drop got, with the route it moves on, "109 of 400 MB · 27% · Wi-Fi", and once `left` is steady
 * (`useTimeLeft`) about how long it has, "about 2 min left", as its own part so each row places it: list rows on a
 * second line, the dock only when it fits. A drop still moving on a confirmed route while the Mac can't be reached
 * loses the percent and the time left, since a frozen number reads as progress, and says it still moves:
 * "109 of 400 MB · still moving on Wi-Fi". A drop sitting still or one that failed keeps its amount:
 * "342 of 400 MB · Paused", "109 of 400 MB · Didn't finish". Each part keeps its words together, so a wrap only
 * falls at " · ".
 */
export const liveParts = (live: DropLive | null, hold: Hold | null, online: boolean, left: string | null = null): LiveParts => {
  if (live?.failed === true) return { head: amountThen(live, "Didn't finish"), left: null };
  if (hold !== null) return { head: hold.still ? amountThen(live, hold.text) : hold.text, left: null };
  if (live === null) return { head: "Starting", left: null };
  if (live.stalled) return { head: HELD, left: null };
  const amount = formatAmount(live.done, live.total, online).split(" · ");
  const route = live.route === null ? null : live.route === "lan" ? "Wi-Fi" : "Tailscale";
  const parts = online ? [...amount, route] : [...amount, route === null ? null : `still moving on ${route}`];
  const head = parts.filter((part) => part !== null).map(glued).join(" · ");
  return { head, left: online && left !== null ? glued(left) : null };
};

/** The whole line on one run of text, time left last: "109 of 400 MB · 27% · Wi-Fi · about 2 min left". */
export const liveLine = (live: DropLive | null, hold: Hold | null, online: boolean, left: string | null = null): string => {
  const parts = liveParts(live, hold, online, left);
  return parts.left === null ? parts.head : `${parts.head} · ${parts.left}`;
};

/** The tone of a drop's line: failed in red, paused in amber, grey otherwise and whenever the Mac can't be reached. */
export const lineTone = (failed: boolean, stopped: boolean, online: boolean): "error" | "warning" | "text3" => (failed ? "error" : stopped && online ? "warning" : "text3");

/**
 * Whether a drop's row shows a confirmed state: the Mac answers, or the drop still runs on a route the engine
 * confirmed while the Mac can't be reached. Its tint stays in colour only then; anything else is grey.
 */
export const isConfirmed =(drop: Drop, live: DropLive | null, online: boolean): boolean => online || (drop.state === "running" && !isStopped(drop, live, online));


export const openSaved = async (file: SavedFile): Promise<void> => {
  if (file.uri === null) return toast.show("Vitals can't find that file anymore", { tone: "bad" });
  await openFile(file.uri, file.mime).catch(() => toast.show("No app on this phone opens that file", { tone: "bad" }));
};

export const installSaved = async (file: SavedFile): Promise<void> => {
  if (file.uri === null) return toast.show("Vitals can't find that file anymore", { tone: "bad" });
  await installApk(file.uri).catch(() => toast.show("Android's installer didn't open. Allow Vitals to install apps in Settings.", { tone: "bad" }));
};

export const shareSaved = async (file: SavedFile): Promise<void> => {
  if (file.uri === null) return toast.show("Vitals can't find that file anymore", { tone: "bad" });
  await Sharing.shareAsync(file.uri, { mimeType: file.mime ?? "application/octet-stream", dialogTitle: file.name }).catch(() => toast.show("Sharing didn't open", { tone: "bad" }));
};

/**
 * iPhone: photos and videos that arrive also go into Photos, where people look for them. The copy in
 * Files stays so Transfers can still open it. Says where to look: Photos when everything is there.
 */
export const placeArrivals = async (files: ReadonlyArray<SavedFile>): Promise<string> => {
  if (Platform.OS !== "ios") return savedTo;
  const media = files.filter((file) => {
    const kind = fileKind(file.name, file.mime);
    return file.uri !== null && (kind === "image" || kind === "video");
  });
  if (media.length === 0) return savedTo;
  const permission = await MediaLibrary.requestPermissionsAsync(true, ["photo", "video"]);
  if (!permission.granted) return savedTo;
  const results = await Promise.all(media.map((file) => (file.uri === null ? Promise.resolve(false) : MediaLibrary.Asset.create(file.uri).then(() => true, () => false))));
  const saved = results.filter(Boolean).length;
  if (saved === 0) return savedTo;
  return saved === files.length ? "Photos" : `Photos and ${savedTo}`;
};

export const saveSavedToPhotos = async (file: SavedFile): Promise<void> => {
  if (file.uri === null) return toast.show("Vitals can't find that file anymore", { tone: "bad" });
  const permission = await MediaLibrary.requestPermissionsAsync(true, ["photo", "video"]);
  if (!permission.granted) return toast.show("Vitals can't save to Photos. Allow it in Settings.", { tone: "bad" });
  const saved = await MediaLibrary.Asset.create(file.uri).then(
    () => true,
    () => false,
  );
  toast.show(saved ? "Saved to Photos" : "Photos didn't take that file", saved ? {} : { tone: "bad" });
};
