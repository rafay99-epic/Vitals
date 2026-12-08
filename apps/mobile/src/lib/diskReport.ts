import { Store } from "@vitals/client-runtime";
import { readSavedDisk, type SavedDisk, worthKeeping } from "@vitals/app/state/disk.ts";
import { File, Paths } from "expo-file-system";

/** The newest disk report this phone got from the Mac, which may be partway through a sizing. */
export const savedDisk = new Store<SavedDisk | null>(null);

/**
 * The last finished report, kept on disk so Disk opens on it at once and shows it, in grey, when the
 * Mac can't be reached. One file for the current pairing; another pairing's report is deleted.
 */
export const keptDisk = new Store<SavedDisk | null>(null);

/**
 * The pairing (this phone's device id in it) whose Mac didn't answer the last disk request, so Disk and a
 * category's breakdown grey out together, and a replaced pairing never inherits the old Mac's silence.
 */
export const diskUnanswered = new Store<string | null>(null);

const file = () => new File(Paths.document, "disk-v1.json");

/**
 * Loads the report kept for this pairing (`owner` is this phone's device id in it), once per owner,
 * and deletes a file kept for another pairing, so a replaced Mac's folder names don't stay on the phone.
 */
export const loadSavedDisk = (owner: string): void => {
  if (savedDisk.get()?.owner === owner) return;
  let mine: SavedDisk | null = null;
  try {
    const target = file();
    if (target.exists) {
      const saved = readSavedDisk(target.textSync());
      if (saved?.owner === owner) mine = saved;
      else target.delete();
    }
  } catch {
    mine = null;
  }
  savedDisk.set(mine);
  keptDisk.set(mine);
};

/** Shows `next` at once; a finished one is also kept, and written to disk when `worthKeeping` says it's new. */
export const keepDisk = (next: SavedDisk): void => {
  savedDisk.set(next);
  if (next.report.sizing !== null) return;
  const previous = keptDisk.get();
  keptDisk.set(next);
  if (!worthKeeping(previous, next)) return;
  try {
    file().write(JSON.stringify(next));
  } catch {
    // The report still shows; only the copy for the next launch is missing.
  }
};

/** Deletes the kept report, so a forgotten Mac's folder names don't stay on the phone. */
export const clearSavedDisk = (): void => {
  savedDisk.set(null);
  keptDisk.set(null);
  diskUnanswered.set(null);
  try {
    const target = file();
    if (target.exists) target.delete();
  } catch {
    // Nothing kept, or the file is already gone.
  }
};
