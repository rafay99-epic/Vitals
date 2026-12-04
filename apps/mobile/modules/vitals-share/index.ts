import { Store } from "@vitals/client-runtime";
import { AppRegistry, Platform } from "react-native";
import { NitroModules } from "react-native-nitro-modules";

import type { NativeEntry, NativePage, PhotosAccess, SharedFolder, VitalsFiles, VitalsShareAndroid, VitalsShareIos } from "./specs/VitalsShare.nitro.ts";

export type { NativeEntry, NativePage, PhotosAccess, SharedFolder };

const TASK = "VitalsShare";

/** Reading files and drawing PDF pages off the JS thread. Null off phones. */
export const nativeFiles = Platform.OS === "android" || Platform.OS === "ios" ? NitroModules.createHybridObject<VitalsFiles>("VitalsFiles") : null;

/** The Android half: background serving, MediaStore recents, thumbnails. Null elsewhere. */
export const androidShare = Platform.OS === "android" ? NitroModules.createHybridObject<VitalsShareAndroid>("VitalsShareAndroid") : null;

/** The iPhone half: PhotoKit and picked folders. Null elsewhere. */
export const iosShare = Platform.OS === "ios" ? NitroModules.createHybridObject<VitalsShareIos>("VitalsShareIos") : null;

let wanted = false;
let release: (() => void) | null = null;

/** True while the link service runs. It turns false on its own when Disconnect is tapped or Android stops it. */
export const linkHeld = new Store<boolean>(false);

if (androidShare !== null) {
  AppRegistry.registerHeadlessTask(TASK, () => () =>
    new Promise<void>((resolve) => {
      if (wanted) release = resolve;
      else resolve();
    }),
  );
}

/** Android keeps the link (and sharing) going after the app closes; iPhone pauses it. */
export const holdsInBackground = androidShare !== null;

const ended = (): void => {
  wanted = false;
  release?.();
  release = null;
  linkHeld.set(false);
};

androidShare?.onLinkStopped(ended);

/**
 * Starts the foreground service that keeps the link to the Mac alive while the app is closed,
 * with its ongoing notification. Only works while the app is on screen (Android rule).
 */
export const holdLink = async (): Promise<boolean> => {
  if (androidShare === null) return false;
  if (wanted) return true;
  wanted = true;
  const started = await androidShare.start();
  if (!started || !wanted) {
    if (started) void androidShare.stop();
    ended();
    return false;
  }
  linkHeld.set(true);
  return true;
};

export const releaseLink = (): void => {
  if (!wanted) return;
  ended();
  void androidShare?.stop();
};

/** The link notification: the Mac's name and how it's connected. */
export const describeLink = (title: string, text: string): void => androidShare?.update(title, text);
