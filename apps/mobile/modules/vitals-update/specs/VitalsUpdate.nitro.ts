import type { HybridObject } from "react-native-nitro-modules";

export type PlayDownload = "idle" | "downloading" | "downloaded";

export type PlayOutcome = "accepted" | "cancelled" | "failed";

/** Why a Play download stopped: `blocked` is Android holding it for battery or storage. */
export type PlayStop = "download" | "blocked" | "cancelled";

/** What Play knows about a newer build. `version` is its versionCode. */
export interface PlayFacts {
  readonly available: boolean;
  readonly version: number;
  readonly immediate: boolean;
  readonly flexible: boolean;
  readonly download: PlayDownload;
}

/** Google Play in-app updates (Android only). */
export interface VitalsUpdate extends HybridObject<{ android: "kotlin" }> {
  /** Undefined when Play can't answer, e.g. the app wasn't installed from Play. */
  check(): Promise<PlayFacts | undefined>;
  /** Opens Play's own update screen. Undefined when Play has nothing to start. */
  start(immediate: boolean): Promise<PlayOutcome | undefined>;
  /** Installs a downloaded flexible update. The app closes and Play reopens it. */
  complete(): void;
  /** One listener at a time; a second call replaces the first. */
  listen(onProgress: (progress: number) => void, onDownloaded: () => void, onStopped: (reason: PlayStop) => void): void;
  unlisten(): void;
}
