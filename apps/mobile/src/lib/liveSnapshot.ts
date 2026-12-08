import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { decodeLiveSnapshot, type LiveSnapshot } from "@vitals/app/state/live.ts";
import type { Remote } from "@vitals/app/state/remote.ts";
import { Directory, File, Paths } from "expo-file-system";
import { useLayoutEffect } from "react";
import { AppState } from "react-native";

/**
 * The Mac's last reading, kept on disk so the next launch opens on it (shown as old) instead of
 * a screen of "--" while the connection comes up. Belongs to one pairing: another one's is ignored.
 */
const SAVE_EVERY_MS = 30_000;

/** One file per pairing, in documents (the cache folder can be emptied by the system), so switching back to a Mac opens on its own reading. */
const file = (owner: string) => new File(Paths.document, `live-v1-${encodeURIComponent(owner)}.json`);

/** Deletes readings kept for any other pairing, so an unpaired Mac's numbers don't stay on the phone. */
const forgetOthers = (owner: string): void => {
  try {
    const mine = file(owner).name;
    for (const entry of new Directory(Paths.document).list()) {
      if (entry instanceof File && entry.name.startsWith("live-v1-") && entry.name !== mine) entry.delete();
    }
  } catch {
    // Best effort: a file left behind is retried on the next launch.
  }
};

const keepLiveSnapshot = (remote: Remote): (() => void) => {
  const owner = remote.credentials.deviceId;
  forgetOthers(owner);
  try {
    const target = file(owner);
    const saved = target.exists ? decodeLiveSnapshot(target.textSync()) : null;
    if (saved?._tag === "Some" && saved.value.owner === owner) remote.live.restore(saved.value.sample, saved.value.at);
  } catch {
    // Nothing kept, or an unreadable file: the screen starts empty and fills when the Mac answers.
  }
  let savedAt = 0;
  const save = () => {
    const sample = remote.live.latest.get();
    const at = remote.live.readingAt.get();
    if (sample === null || at === null || at <= savedAt) return;
    try {
      const snapshot: LiveSnapshot = { owner, at, sample };
      file(owner).write(JSON.stringify(snapshot));
      savedAt = at;
    } catch {
      // Keeping it is best effort; the next save tries again.
    }
  };
  const stopReading = remote.live.readingAt.subscribe(() => {
    if (Date.now() - savedAt >= SAVE_EVERY_MS) save();
  });
  const appState = AppState.addEventListener("change", (next) => next !== "active" && save());
  return () => {
    stopReading();
    appState.remove();
    save();
  };
};

/** Restores the last reading before the first paint and keeps it current while the app shell is up. */
export const useLiveSnapshot = (): void => {
  const remote = useRemote();
  useLayoutEffect(() => keepLiveSnapshot(remote), [remote]);
};
