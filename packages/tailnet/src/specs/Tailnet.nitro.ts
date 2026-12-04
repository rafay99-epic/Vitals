import type { HybridObject } from "react-native-nitro-modules";

/** Embedded Tailscale node (tsnet) that tunnels the app's Wi-Fi route to the Mac from anywhere. */
export interface VitalsTailnet extends HybridObject<{ ios: "swift"; android: "kotlin" }> {
  start(hostname: string): Promise<void>;
  /** The backend state and the sign-in URL, as "state|url". */
  state(): Promise<string>;
  /** Asks for a new sign-in URL when a saved node lost its login (key expired, node removed). */
  login(): Promise<void>;
  /** Tells the node the phone switched networks; the native side reads the new default interface. */
  networkChanged(): Promise<void>;
  /** Forwards a local port to `target` over the tailnet and returns that port. */
  forward(target: string): Promise<number>;
  stop(): Promise<void>;
  /** Logs out, stops the node and deletes its saved login, so the next start signs in fresh. */
  signOut(): Promise<void>;
}

export type TransferRoute = "lan" | "tailnet";

export type DropSummaryState = "moving" | "paused" | "offline" | "done" | "failed" | "cancelled";

/**
 * A drop as the system shows it: the iPhone's Live Activity and Dynamic Island, Android's live notification.
 * `filesDone` and `bytesDone` count only what the receiving side confirmed.
 */
export interface DropSummary {
  readonly dropId: string;
  readonly title: string;
  readonly files: number;
  readonly filesDone: number;
  readonly bytes: number;
  readonly bytesDone: number;
  readonly state: DropSummaryState;
}

/**
 * File transfers to and from the Mac. Jobs are JSON: the Go engine defines and parses them, so
 * there is one parser, not one per platform.
 */
export interface VitalsDrop extends HybridObject<{ ios: "swift"; android: "kotlin" }> {
  readonly canInstallApps: boolean;
  /** Uploads the native engine takes at once. The iPhone hands them all to iOS's background uploader, so it takes many. */
  readonly uploadSlots: number;
  /** One set of listeners; a second call replaces the first. */
  listen(
    onProgress: (job: string, done: number, total: number, route: TransferRoute) => void,
    onDone: (job: string, sha256: string, uri: string | undefined) => void,
    onError: (job: string, message: string, retryable: boolean) => void,
    onActivityToken: (dropId: string, token: string) => void,
  ): void;
  summarize(summary: DropSummary): void;
  upload(job: string): Promise<void>;
  download(job: string): Promise<void>;
  cancel(job: string): Promise<void>;
  installApk(uri: string): Promise<void>;
  openFile(uri: string, mime: string | undefined): Promise<void>;
}
