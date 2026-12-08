import { Store } from "@vitals/client-runtime";
import { decodeSavedDisk, type SavedDisk } from "@vitals/app/state/disk.ts";
import { File, Paths } from "expo-file-system";

/**
 * The last disk report this phone got from the Mac, kept on disk so Disk opens on it at once and
 * still shows it, in grey, when the Mac can't be reached. One file for the current pairing; another
 * pairing's report is never shown.
 */
export const savedDisk = new Store<SavedDisk | null>(null);

const file = () => new File(Paths.document, "disk-v1.json");

/** Loads the report kept for this pairing (`owner` is this phone's device id in it), once per owner. */
export const loadSavedDisk = (owner: string): void => {
  if (savedDisk.get()?.owner === owner) return;
  try {
    const target = file();
    const saved = target.exists ? decodeSavedDisk(target.textSync()) : null;
    savedDisk.set(saved?._tag === "Some" && saved.value.owner === owner ? saved.value : null);
  } catch {
    savedDisk.set(null);
  }
};

export const keepDisk = (next: SavedDisk): void => {
  savedDisk.set(next);
  try {
    file().write(JSON.stringify(next));
  } catch {
    // The report still shows; only the copy for the next launch is missing.
  }
};
