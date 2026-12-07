import { Platform } from "react-native";
import { NitroModules } from "react-native-nitro-modules";

import type { PlayFacts, PlayOutcome, PlayStop, VitalsUpdate } from "./specs/VitalsUpdate.nitro.ts";

export type { PlayFacts, PlayOutcome, PlayStop };

type Events = {
  onProgress: (event: { readonly progress: number }) => void;
  onDownloaded: () => void;
  onStopped: (event: { readonly reason: PlayStop }) => void;
};

// Null on iOS: every call below is then a no-op.
const native = Platform.OS === "android" ? NitroModules.createHybridObject<VitalsUpdate>("VitalsUpdate") : null;

export const playModule = native !== null;

export const checkPlayStore = async (): Promise<PlayFacts | null> => (await native?.check()) ?? null;

/** Opens Play's own update screen. Null when Play has nothing to start. */
export const startPlayStore = async (immediate: boolean): Promise<PlayOutcome | null> => (await native?.start(immediate)) ?? null;

/** Installs a downloaded flexible update. The app closes and Play reopens it. */
export const completePlayStore = (): void => native?.complete();

export const onPlayStore = (on: Events): { readonly remove: () => void } => {
  if (native === null) return { remove: () => undefined };
  native.listen(
    (progress) => on.onProgress({ progress }),
    () => on.onDownloaded(),
    (reason) => on.onStopped({ reason }),
  );
  return { remove: () => native.unlisten() };
};
