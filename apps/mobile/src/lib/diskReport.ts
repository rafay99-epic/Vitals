import { Store } from "@vitals/client-runtime";
import { readSavedDisk, type SavedDisk, worthKeeping } from "@vitals/app/state/disk.ts";
import { File, Paths } from "expo-file-system";

/**
 * The last disk report this phone got from the Mac, kept on disk so Disk opens on it at once and
 * still shows it, in grey, when the Mac can't be reached. One file for the current pairing; another
 * pairing's report is never shown.
 */
export const savedDisk = new Store<SavedDisk | null>(null);

/** True while the Mac doesn't answer Disk's last request, so Disk and a category's breakdown grey out together. */
export const diskUnanswered = new Store(false);

const file = () => new File(Paths.document, "disk-v1.json");

/** Loads the report kept for this pairing (`owner` is this phone's device id in it), once per owner. */
export const loadSavedDisk = (owner: string): void => {
  if (savedDisk.get()?.owner === owner) return;
  try {
    const target = file();
    const saved = target.exists ? readSavedDisk(target.textSync()) : null;
    savedDisk.set(saved?.owner === owner ? saved : null);
  } catch {
    savedDisk.set(null);
  }
};

/** Shows `next` at once; writes it to disk only when `worthKeeping` says it's a new finished report. */
export const keepDisk = (next: SavedDisk): void => {
  const previous = savedDisk.get();
  savedDisk.set(next);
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
  diskUnanswered.set(false);
  try {
    const target = file();
    if (target.exists) target.delete();
  } catch {
    // Nothing kept, or the file is already gone.
  }
};
